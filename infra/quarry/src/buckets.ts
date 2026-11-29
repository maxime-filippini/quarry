import * as Cloudflare from "@alchemy.run/cloudflare";

export const RawMarketDataBucket = Cloudflare.R2.Bucket("RawMarketData");
