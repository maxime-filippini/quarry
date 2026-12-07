import * as Cloudflare from "@alchemy.run/cloudflare";
import { Effect, Layer } from "effect";
import { makeD1CatalogLayer } from "./adapters/d1-catalog.ts";
import { makeR2ObjectStoreLayer } from "./adapters/r2-object-store.ts";
import { RawMarketDataBucket } from "./buckets.ts";
import { QuarryDatabase } from "./database.ts";
import { makeWorkerHttpApp } from "./routes.ts";

export default Cloudflare.Worker(
  "Worker",
  {
    main: import.meta.url,
  },
  Effect.gen(function* () {
    const bucket = yield* Cloudflare.R2.ReadWriteBucket(RawMarketDataBucket);
    const database = yield* Cloudflare.D1.QueryDatabase(QuarryDatabase);

    const services = Layer.mergeAll(makeR2ObjectStoreLayer(bucket), makeD1CatalogLayer(database));
    const app = yield* makeWorkerHttpApp;

    return {
      fetch: app.pipe(Effect.provide(services)),
    };
  })

    // Provide the Cloudflare bindings so R2 and D1 can be resolved
    .pipe(
      Effect.provide(
        Layer.mergeAll(Cloudflare.R2.ReadWriteBucketBinding, Cloudflare.D1.QueryDatabaseBinding),
      ),
    ),
);
