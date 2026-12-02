import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { RawMarketDataBucket } from "./buckets.ts";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import { makeR2ObjectStoreLayer } from "./adapters/r2-object-store.ts";
import { ObjectStore } from "@quarry/data";

export default Cloudflare.Worker(
  "Worker",
  {
    main: import.meta.url,
  },
  Effect.gen(function* () {
    const bucket = yield* Cloudflare.R2.ReadWriteBucket(RawMarketDataBucket);
    const layer = makeR2ObjectStoreLayer(bucket);

    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        const store = yield* ObjectStore;

        const key = request.url.split("/").pop()!;

        if (request.method === "PUT") {
          const body = new Uint8Array(yield* request.arrayBuffer);
          yield* store.put(key, body, {
            contentType: request.headers["content-type"],
          });
          return HttpServerResponse.empty({ status: 201 });
        }

        const object = yield* store.get(key);
        return HttpServerResponse.stream(object.stream, {
          contentType: object.contentType,
          contentLength: object.size,
        });
      }).pipe(
        Effect.provide(layer),
        Effect.catchTags({
          ObjectNotFoundError: () =>
            Effect.succeed(HttpServerResponse.text("Not found", { status: 404 })),
          StorageError: (error) =>
            Effect.succeed(HttpServerResponse.text(error.message, { status: 500 })),
        }),
      ),
    };
  })

    // Provides the binding so the bucket can be found
    .pipe(Effect.provide(Cloudflare.R2.ReadWriteBucketBinding)),
);
