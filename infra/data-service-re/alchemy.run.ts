import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Cloudflare from "@alchemy.run/cloudflare";
import { RawMarketDataBucket } from "./src/buckets.ts";
import Worker from "./src/worker.ts";

export default Alchemy.Stack(
  "DataService",
  {
    providers: Cloudflare.providers(),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const rawMarketDataBucket = yield* RawMarketDataBucket;
    const worker = yield* Worker;

    return {
      rawMarketDataBucketName: rawMarketDataBucket.bucketName,
      url: worker.url,
    };
  }),
);
