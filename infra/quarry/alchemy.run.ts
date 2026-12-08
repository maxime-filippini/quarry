import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Cloudflare from "@alchemy.run/cloudflare";
import { RawMarketDataBucket } from "./src/buckets.ts";
import { QuarryDatabase } from "./src/database.ts";
import Worker from "./src/worker.ts";
import { AdminCliToken } from "./src/service_tokens/admin_cli.ts";

export default Alchemy.Stack(
  "Quarry",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const rawMarketDataBucket = yield* RawMarketDataBucket;
    const database = yield* QuarryDatabase;
    const worker = yield* Worker;
    const adminCliToken = yield* AdminCliToken;

    return {
      rawMarketDataBucketName: rawMarketDataBucket.bucketName,
      databaseName: database.databaseName,
      databaseId: database.databaseId,
      url: worker.url,
      adminCliTokenClientId: adminCliToken.clientId,
      adminCliTokenExpiresAt: adminCliToken.expiresAt,
    };
  }),
);
