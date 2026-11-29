import { Schema } from "effect";
import { DataProviderId } from "#/data_provider.ts";
import { DailyEodDataset } from "#/market_data/datasets/daily_eod.ts";
import { FxRateDataset } from "#/market_data/datasets/fx_rate.ts";
import { MarketDatasetTarget } from "#/market_data/target.ts";

export const MarketDataset = Schema.Union([DailyEodDataset, FxRateDataset]).pipe(
  Schema.toTaggedUnion("_tag"),
);
export type MarketDataset = typeof MarketDataset.Type;

export const MarketDatasetKind = Schema.Literals(MarketDatasetTarget.discriminants);
export type MarketDatasetKind = typeof MarketDatasetKind.Type;

export const marketDatasetKey = MarketDatasetTarget.match({
  DailyEod: ({ asset }) => `daily-eod-prices/${asset.id}`,
  FxRate: ({ pair }) => `daily-fx-rates/${pair.baseCurrency.iso}-${pair.quoteCurrency.iso}`,
});

export const ProviderSymbolMapping = Schema.Struct({
  provider: DataProviderId,
  target: MarketDatasetTarget,
  symbol: Schema.NonEmptyString,
});
export type ProviderSymbolMapping = typeof ProviderSymbolMapping.Type;

export { DailyEodDataset, FxRateDataset, MarketDatasetTarget };
