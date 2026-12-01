import { Schema, SchemaTransformation } from "effect";
import { areDatesUnique, IsoDate } from "#/date.ts";
import { DataProviderId } from "#/data_provider.ts";
import { DateRangeParams, defineMarketDataset } from "#/market_data/dataset.ts";
import { PositiveFinite } from "#/numbers.ts";
import { Currency, CurrencyCode, currencyFromCode } from "#/currency.ts";

export const FX_RATE_DATASET_ID = "fx_rate" as const;

export const FxPair = Schema.Struct({
  baseCurrency: Currency,
  quoteCurrency: Currency,
}).check(
  Schema.makeFilter((pair) => pair.baseCurrency.iso !== pair.quoteCurrency.iso, {
    message: "FX pair base and quote currencies must differ",
  }),
);
export type FxPair = typeof FxPair.Type;

const isCurrencyCode = Schema.is(CurrencyCode);

export const FxPairFromString = Schema.String.check(
  Schema.isPattern(/^[A-Z]{3}-[A-Z]{3}$/, {
    message: "Expected FX pair in BASE-QUOTE format (e.g. EUR-USD)",
  }),
  Schema.makeFilter(
    (s) => {
      const [base, quote] = s.split("-");
      return isCurrencyCode(base) && isCurrencyCode(quote);
    },
    { message: "Both currencies must be valid ISO 4217 codes (e.g. EUR-USD)" },
  ),
).pipe(
  Schema.decodeTo(
    FxPair,
    SchemaTransformation.transform<typeof FxPair.Encoded, string>({
      decode: (s) => {
        const [base, quote] = s.split("-") as [CurrencyCode, CurrencyCode];
        return {
          baseCurrency: currencyFromCode(base),
          quoteCurrency: currencyFromCode(quote),
        };
      },
      encode: (pair) => `${pair.baseCurrency.iso}-${pair.quoteCurrency.iso}`,
    }),
  ),
);

export const FxRateSubject = FxPair;
export type FxRateSubject = typeof FxRateSubject.Type;

// Convention: 1 baseCurrency = `rate` quoteCurrency (e.g. EUR/USD = 1.10 → 1 EUR = 1.10 USD)
export const FxRate = Schema.Struct({
  date: IsoDate,
  rate: PositiveFinite,
});
export type FxRate = typeof FxRate.Type;

export const FxRateDataset = Schema.TaggedStruct(FX_RATE_DATASET_ID, {
  subject: FxRateSubject,
  providerId: DataProviderId,
  observations: Schema.Array(FxRate).check(
    Schema.makeFilter(areDatesUnique, { message: "Duplicate date in FX rate series" }),
  ),
});
export type FxRateDataset = typeof FxRateDataset.Type;

export const fxRateDatasetDefinition = defineMarketDataset({
  id: FX_RATE_DATASET_ID,
  subject: FxRateSubject,
  dataset: FxRateDataset,
  params: DateRangeParams,
  key: (subject) => `daily-fx-rates/${subject.baseCurrency.iso}-${subject.quoteCurrency.iso}`,
  extractFromPortfolio: (portfolio) => {
    const out: Array<FxRateSubject> = [];
    for (const snapshot of portfolio.snapshots) {
      for (const holding of snapshot.holdings) {
        if (holding.asset.quoteCurrency.iso !== portfolio.baseCurrency.iso) {
          out.push(
            FxPair.make({
              baseCurrency: holding.asset.quoteCurrency,
              quoteCurrency: portfolio.baseCurrency,
            }),
          );
        }
      }
    }
    return out;
  },
});
