import { Schema } from "effect";
import { Currency } from "#/currency.ts";
import { DailyEodTarget } from "#/market_data/datasets/daily_eod.ts";
import { FxRateTarget } from "#/market_data/datasets/fx_rate.ts";

export const FxPair = Schema.Struct({
  baseCurrency: Currency,
  quoteCurrency: Currency,
}).check(
  Schema.makeFilter((pair) => pair.baseCurrency.iso !== pair.quoteCurrency.iso, {
    message: "FX pair base and quote currencies must differ",
  }),
);
export type FxPair = typeof FxPair.Type;

export const MarketDatasetTarget = Schema.Union([DailyEodTarget, FxRateTarget]).pipe(
  Schema.toTaggedUnion("_tag"),
);
export type MarketDatasetTarget = typeof MarketDatasetTarget.Type;
