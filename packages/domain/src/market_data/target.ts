import { Schema } from "effect";
import { DailyEodTarget } from "#/market_data/datasets/daily_eod.ts";
import { FxRateTarget } from "#/market_data/datasets/fx_rate.ts";

export const MarketDatasetTarget = Schema.Union([DailyEodTarget, FxRateTarget]).pipe(
  Schema.toTaggedUnion("_tag"),
);
export type MarketDatasetTarget = typeof MarketDatasetTarget.Type;
