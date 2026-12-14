import * as Cloudflare from "@alchemy.run/cloudflare";
import { Effect, Layer, Option } from "effect";
import { makeD1CatalogLayer } from "./adapters/d1-catalog.ts";
import { makeR2ObjectStoreLayer } from "./adapters/r2-object-store.ts";
import { RawMarketDataBucket } from "./buckets.ts";
import { QuarryDatabase } from "./database.ts";
import { makeHttpApp } from "@quarry/api";
import { MyEmailPolicy } from "./access/my_email_policy.ts";
import { AdminCliPolicy } from "./access/admin_cli.ts";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import DailyRun from "./daily-run.ts";

const props = Effect.gen(function* () {
  const emailPolicy = yield* MyEmailPolicy;
  const adminCliPolicy = yield* AdminCliPolicy;
  return {
    main: import.meta.url,
    access: {
      policies: [emailPolicy, adminCliPolicy],
    },
  };
});

const handler = Effect.gen(function* () {
  const bucket = yield* Cloudflare.R2.ReadWriteBucket(RawMarketDataBucket);
  const database = yield* Cloudflare.D1.QueryDatabase(QuarryDatabase);
  const dailyRun = yield* DailyRun;

  const services = Layer.mergeAll(makeR2ObjectStoreLayer(bucket), makeD1CatalogLayer(database));
  const app = yield* makeHttpApp;

  return {
    fetch: Effect.gen(function* () {
      const accessContext = yield* Cloudflare.Access.Context;

      if (accessContext === undefined) {
        yield* Effect.logWarning("Request attempted without proper Access context.");
        return HttpServerResponse.text("Forbidden", { status: 403 });
      }

      // Spike - To be removed ------------------------------------------------
      const req = yield* HttpServerRequest.HttpServerRequest;
      const path = HttpServerRequest.toURL(req).pipe(
        Option.map((url) => url.pathname),
        Option.getOrElse(() => req.url),
      );

      if (req.method === "POST" && path === "/spike/runs") {
        const instance = yield* dailyRun.create();
        return yield* HttpServerResponse.json({
          message: "Successfully created DailyRun instance",
          id: instance.id,
        });
      }

      const match = path.match(/^\/spike\/runs\/([^/]+)$/);
      if (req.method === "GET" && match) {
        const id = match[1];
        const instance = yield* dailyRun.get(id);
        const status = yield* instance.status();
        return yield* HttpServerResponse.json(status);
      }
      // -----------------------------------------------------------------------

      return yield* app;
    }).pipe(Effect.provide(services)),
  };
}).pipe(
  Effect.provide(
    Layer.mergeAll(Cloudflare.R2.ReadWriteBucketBinding, Cloudflare.D1.QueryDatabaseBinding),
  ),
);

export default class QuarryWorker extends Cloudflare.Worker<QuarryWorker>()(
  "Worker",
  props,
  handler,
) {}
