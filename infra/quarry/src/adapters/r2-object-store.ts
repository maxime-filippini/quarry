import { ReadWriteBucketClient } from "@alchemy.run/cloudflare/R2";
import {
  ObjectNotFoundError,
  ObjectStore,
  ObjectStoreImpl,
  StorageError,
} from "@quarry/data/storage";
import { RuntimeContext } from "alchemy";
import { Effect, Layer, Stream } from "effect";

/** Small layer that maps an actual R2 bucket onto the generic ObjectStore
 * service defined in the data app.
 */
export const makeR2ObjectStoreLayer = (client: ReadWriteBucketClient) =>
  Layer.effect(ObjectStore)(
    Effect.gen(function* () {
      const ctx = yield* RuntimeContext;

      const get: ObjectStoreImpl["get"] = Effect.fn("R2ObjectStore.get")(function* (key) {
        const object = yield* client.get(key).pipe(
          Effect.mapError((cause) => new StorageError({ key, operation: "get", cause })),
          Effect.provideService(RuntimeContext, ctx),
        );

        if (object === null) {
          return yield* new ObjectNotFoundError({ key });
        }

        const mapReadError = (cause: unknown) => new StorageError({ key, operation: "get", cause });

        return {
          key,
          contentType: object.httpMetadata?.contentType,
          size: object.size,
          stream: object.body.pipe(Stream.mapError(mapReadError)),
          bytes: () => object.bytes().pipe(Effect.mapError(mapReadError)),
          text: () => object.text().pipe(Effect.mapError(mapReadError)),
        };
      });

      const put: ObjectStoreImpl["put"] = (key, body, options) => {
        const opts = {
          httpMetadata: options?.contentType ? { contentType: options.contentType } : undefined,
        };

        return client.put(key, body, opts).pipe(
          Effect.asVoid,
          Effect.mapError((cause) => new StorageError({ key, operation: "put", cause })),
          Effect.provideService(RuntimeContext, ctx),
        );
      };

      return ObjectStore.of({ get, put });
    }),
  );
