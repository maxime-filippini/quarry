import { Schema } from "effect";
import { areDatesUnique, IsoDate } from "#/date.ts";
import { SecurityAsset } from "#/asset.ts";
import { DataProviderId } from "#/data_provider.ts";
import { DateRangeParams, defineMarketDataset } from "#/market_data/dataset.ts";
import { NonNegativeFinite, PositiveFinite } from "#/numbers.ts";
import { AssetHolding } from "#/portfolio.ts";

export const EOD_PRICES_DATASET_ID = "eod_prices" as const;

export const EodPricesSubject = SecurityAsset;
export type EodPricesSubject = typeof EodPricesSubject.Type;

export const EodPrice = Schema.Struct({
  date: IsoDate,
  open: Schema.optional(PositiveFinite),
  high: Schema.optional(PositiveFinite),
  low: Schema.optional(PositiveFinite),
  close: PositiveFinite,
  adjustedClose: Schema.optional(PositiveFinite),
  volume: Schema.optional(NonNegativeFinite),
});
export type EodPrice = typeof EodPrice.Type;

export const EodPricesDataset = Schema.TaggedStruct(EOD_PRICES_DATASET_ID, {
  subject: EodPricesSubject,
  providerId: DataProviderId,
  observations: Schema.Array(EodPrice).check(
    Schema.makeFilter(areDatesUnique, { message: "Duplicate date in EOD price series" }),
  ),
});
export type EodPricesDataset = typeof EodPricesDataset.Type;

export const eodPricesDatasetDefinition = defineMarketDataset({
  id: EOD_PRICES_DATASET_ID,
  subject: EodPricesSubject,
  dataset: EodPricesDataset,
  params: DateRangeParams,
  key: (subject) => `daily-eod-prices/${subject.id}`,
  extractFromPortfolio: (portfolio) => {
    const out: Array<EodPricesSubject> = [];
    for (const snapshot of portfolio.snapshots) {
      for (const holding of snapshot.holdings) {
        if (AssetHolding.guards.SecurityHolding(holding)) {
          out.push(holding.asset);
        }
      }
    }
    return out;
  },
});
