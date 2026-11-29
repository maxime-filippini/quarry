import { Schema } from "effect";
import { areDatesUnique, IsoDate } from "#/date.ts";
import { DataProviderId } from "#/data_provider.ts";
import { PositiveFinite } from "#/numbers.ts";
import { Currency } from "../../currency.ts";

const TAG = "FxRate";

export const FxPair = Schema.Struct({
  baseCurrency: Currency,
  quoteCurrency: Currency,
}).check(
  Schema.makeFilter((pair) => pair.baseCurrency.iso !== pair.quoteCurrency.iso, {
    message: "FX pair base and quote currencies must differ",
  }),
);
export type FxPair = typeof FxPair.Type;

// Convention: 1 baseCurrency = `rate` quoteCurrency (e.g. EUR/USD = 1.10 → 1 EUR = 1.10 USD)
export const FxRate = Schema.Struct({
  date: IsoDate,
  rate: PositiveFinite,
});
export type FxRate = typeof FxRate.Type;

export const FxRateDataset = Schema.TaggedStruct(TAG, {
  pair: FxPair,
  providerId: DataProviderId,
  observations: Schema.Array(FxRate).check(
    Schema.makeFilter(areDatesUnique, { message: "Duplicate date in FX rate series" }),
  ),
});

export const FxRateTarget = Schema.TaggedStruct(TAG, {
  pair: FxPair,
});
