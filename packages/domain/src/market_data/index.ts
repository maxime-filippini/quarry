import { Schema } from "effect";
import { SecurityAsset } from "#/asset.ts";
import { eodPricesDatasetDefinition } from "#/market_data/datasets/eod_prices.ts";
import { FxPair, fxRateDatasetDefinition } from "#/market_data/datasets/fx_rate.ts";

export * from "#/market_data/dataset.ts";
export * from "#/market_data/datasets/eod_prices.ts";
export * from "#/market_data/datasets/fx_rate.ts";
export * from "#/market_data/errors.ts";
export * from "#/market_data/validation.ts";

export const MARKET_DATASETS = {
  [eodPricesDatasetDefinition.id]: eodPricesDatasetDefinition,
  [fxRateDatasetDefinition.id]: fxRateDatasetDefinition,
} as const;

export type MarketDatasetRegistry = typeof MARKET_DATASETS;
export type MarketDatasetId = keyof MarketDatasetRegistry;

const MARKET_DATASET_IDS = Object.keys(MARKET_DATASETS) as [MarketDatasetId, ...MarketDatasetId[]];

export const MarketDatasetId = Schema.Literals(MARKET_DATASET_IDS);

export type MarketDatasetSubject<K extends MarketDatasetId = MarketDatasetId> =
  MarketDatasetRegistry[K]["subject"]["Type"];

export type MarketDatasetParams<K extends MarketDatasetId = MarketDatasetId> =
  MarketDatasetRegistry[K]["params"]["Type"];

export const MarketDataset = Schema.Union([
  MARKET_DATASETS.eod_prices.dataset,
  MARKET_DATASETS.fx_rate.dataset,
]).pipe(Schema.toTaggedUnion("_tag"));
export type MarketDataset = typeof MarketDataset.Type;

export const marketDatasetKey = <K extends MarketDatasetId>(
  dataset: K,
  subject: MarketDatasetSubject<K>,
): string => {
  const entry = MARKET_DATASETS[dataset] as {
    readonly key: (subject: MarketDatasetSubject<K>) => string;
  };
  return entry.key(subject);
};

export const MarketSubject = Schema.Union([SecurityAsset, FxPair]);
export type MarketSubject = typeof MarketSubject.Type;

// A request for a dataset
export const MarketDatasetRequest = Schema.Union([
  Schema.Struct({
    datasetId: Schema.Literal(MARKET_DATASETS.eod_prices.id),
    params: MARKET_DATASETS.eod_prices.params,
  }),
  Schema.Struct({
    datasetId: Schema.Literal(MARKET_DATASETS.fx_rate.id),
    params: MARKET_DATASETS.fx_rate.params,
  }),
]).pipe(Schema.toTaggedUnion("datasetId"));
export type MarketDatasetRequest = typeof MarketDatasetRequest.Type;

// Compile-time guard ensuring MarketDataset stays in sync with MARKET_DATASETS
type AssertTrue<T extends true> = T;
type AssertSameKeys<A, B> = [Exclude<A, B>] extends [never]
  ? [Exclude<B, A>] extends [never]
    ? true
    : never
  : never;

type _MarketDatasetSyncCheck = AssertTrue<AssertSameKeys<MarketDatasetId, MarketDataset["_tag"]>>;
type _MarketDatasetRequestSyncCheck = AssertTrue<
  AssertSameKeys<MarketDatasetId, MarketDatasetRequest["datasetId"]>
>;
