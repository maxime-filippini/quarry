import {
  DataProviderId,
  EodPrice,
  EodPricesDataset,
  type EodPricesSubject,
  FxRate,
  FxRateDataset,
  type FxRateSubject,
} from "@quarry/domain";
import { Effect, Result, Schema } from "effect";
import { EodhdEodPriceBar } from "#/providers/eodhd/schemas.ts";
import type { RejectedObservation } from "#/providers/types.ts";

const EODHD_PROVIDER_ID = DataProviderId.make("eodhd");

const RawRowArrayFromJson = Schema.fromJsonString(Schema.Array(Schema.Unknown));

const decodeRawRowArray = Schema.decodeUnknownEffect(RawRowArrayFromJson);
const decodeEodhdBar = Schema.decodeUnknownResult(EodhdEodPriceBar);
const decodeEodPrice = Schema.decodeUnknownResult(EodPrice);
const decodeFxRate = Schema.decodeUnknownResult(FxRate);

const toEodPriceCandidate = (bar: EodhdEodPriceBar) => ({
  date: bar.date,
  open: bar.open,
  high: bar.high,
  low: bar.low,
  close: bar.close,
  adjustedClose: bar.adjusted_close,
  volume: bar.volume,
});

const toFxRateCandidate = (bar: EodhdEodPriceBar) => ({
  date: bar.date,
  rate: bar.close,
});

const normalizeRows = <Candidate, Observation>(
  rows: ReadonlyArray<unknown>,
  mapBar: (bar: EodhdEodPriceBar) => Candidate,
  decodeObservation: (candidate: Candidate) => Result.Result<Observation, Schema.SchemaError>,
): {
  readonly observations: ReadonlyArray<Observation>;
  readonly rejected: ReadonlyArray<RejectedObservation>;
} => {
  const observations: Array<Observation> = [];
  const rejected: Array<RejectedObservation> = [];

  for (let index = 0; index < rows.length; index++) {
    const raw = rows[index];
    const result = decodeEodhdBar(raw).pipe(Result.map(mapBar), Result.flatMap(decodeObservation));

    if (Result.isFailure(result)) {
      rejected.push({
        index,
        raw,
        reason: result.failure.message,
        cause: result.failure,
      });
    } else {
      observations.push(result.success);
    }
  }

  return { observations, rejected };
};

export const normalizeEodhdEodPrices = (
  raw: string,
  subject: EodPricesSubject,
): Effect.Effect<
  {
    readonly dataset: EodPricesDataset;
    readonly rejected: ReadonlyArray<RejectedObservation>;
  },
  Schema.SchemaError
> =>
  Effect.gen(function* () {
    // Make sure the raw data was an array of objects
    const rows = yield* decodeRawRowArray(raw);

    // Split between valid observations and rejected data
    const { observations, rejected } = normalizeRows(rows, toEodPriceCandidate, decodeEodPrice);

    // Construct the dataset
    const dataset = yield* EodPricesDataset.makeEffect({
      subject,
      providerId: EODHD_PROVIDER_ID,
      observations,
    }).pipe(Effect.mapError((issue) => new Schema.SchemaError(issue)));

    return { dataset, rejected };
  });

export const normalizeEodhdFxRates = (
  raw: string,
  subject: FxRateSubject,
): Effect.Effect<
  {
    readonly dataset: FxRateDataset;
    readonly rejected: ReadonlyArray<RejectedObservation>;
  },
  Schema.SchemaError
> =>
  Effect.gen(function* () {
    const rows = yield* decodeRawRowArray(raw);
    const { observations, rejected } = normalizeRows(rows, toFxRateCandidate, decodeFxRate);
    const dataset = yield* FxRateDataset.makeEffect({
      subject,
      providerId: EODHD_PROVIDER_ID,
      observations,
    }).pipe(Effect.mapError((issue) => new Schema.SchemaError(issue)));
    return { dataset, rejected };
  });
