import {
  marketDatasetKey,
  type MarketDatasetId,
  type MarketDatasetRegistry,
  type MarketDatasetSubject,
} from "@quarry/domain";
import { Context, Data, Effect, Layer, Match, type Schema } from "effect";
import { normalizeEodhdEodPrices, normalizeEodhdFxRates } from "#/providers/eodhd/normalizer.ts";
import type { RejectedObservation } from "#/providers/types.ts";
import { ObjectStore } from "#/storage.ts";
import type { ProviderId } from "#/symbols.ts";
import { rawDatasetKey } from "#/writer.ts";

export class ReadError extends Data.TaggedError("ReadError")<{
  readonly key: string;
  readonly providerId: ProviderId;
  readonly datasetId: MarketDatasetId;
  readonly cause: unknown;
}> {}

export class DatasetNotFoundError extends Data.TaggedError("DatasetNotFoundError")<{
  readonly key: string;
  readonly providerId: ProviderId;
  readonly datasetId: MarketDatasetId;
  readonly cause: unknown;
}> {}

export class DatasetDecodeError extends Data.TaggedError("DatasetDecodeError")<{
  readonly key: string;
  readonly providerId: ProviderId;
  readonly datasetId: MarketDatasetId;
  readonly cause: unknown;
}> {}

export type DatasetReaderError = DatasetNotFoundError | DatasetDecodeError | ReadError;

// Get the dataset type from a dataset ID
export type MarketDatasetFor<K extends MarketDatasetId> =
  MarketDatasetRegistry[K]["dataset"]["Type"];

export type ReadDatasetInput<K extends MarketDatasetId = MarketDatasetId> = {
  readonly datasetId: K;
  readonly subject: MarketDatasetSubject<K>;
  readonly providerId: ProviderId;
};

export type ReadDatasetOutput<K extends MarketDatasetId = MarketDatasetId> = {
  readonly dataset: MarketDatasetFor<K>;
  readonly rejected: ReadonlyArray<RejectedObservation>;
};

export interface DatasetReaderImpl {
  readonly read: <K extends MarketDatasetId>(
    input: ReadDatasetInput<K>,
  ) => Effect.Effect<ReadDatasetOutput<K>, DatasetReaderError>;
}

type NarrowedReadInput = {
  [K in MarketDatasetId]: ReadDatasetInput<K>;
}[MarketDatasetId];

const normalizeRawDataset = <K extends MarketDatasetId>(
  input: ReadDatasetInput<K>,
  raw: string,
): Effect.Effect<ReadDatasetOutput<K>, Schema.SchemaError> => {
  const narrowed = input as NarrowedReadInput;

  const result = Match.value(narrowed.providerId).pipe(
    Match.when("eodhd", () =>
      Match.value(narrowed).pipe(
        Match.discriminatorsExhaustive("datasetId")({
          eod_prices: ({ subject }) => normalizeEodhdEodPrices(raw, subject),
          fx_rate: ({ subject }) => normalizeEodhdFxRates(raw, subject),
        }),
      ),
    ),
    Match.exhaustive,
  );

  return result as Effect.Effect<ReadDatasetOutput<K>, Schema.SchemaError>;
};

export class DatasetReader extends Context.Service<DatasetReader, DatasetReaderImpl>()(
  "@quarry/data/reader/DatasetReader",
) {
  static readonly layer = Layer.effect(
    DatasetReader,
    Effect.gen(function* () {
      const store = yield* ObjectStore;

      const read: DatasetReaderImpl["read"] = <K extends MarketDatasetId>(
        input: ReadDatasetInput<K>,
      ): Effect.Effect<ReadDatasetOutput<K>, DatasetReaderError> => {
        const datasetKey = marketDatasetKey(input.datasetId, input.subject);
        const key = rawDatasetKey(input.providerId, datasetKey);

        return Effect.gen(function* () {
          const object = yield* store.get(key);
          const raw = yield* object.text();

          return yield* normalizeRawDataset(input, raw).pipe(
            Effect.mapError(
              (cause) =>
                new DatasetDecodeError({
                  key,
                  providerId: input.providerId,
                  datasetId: input.datasetId,
                  cause,
                }),
            ),
          );
        }).pipe(
          Effect.catchTags({
            ObjectNotFoundError: (cause) =>
              Effect.fail(
                new DatasetNotFoundError({
                  key,
                  providerId: input.providerId,
                  datasetId: input.datasetId,
                  cause,
                }),
              ),
            StorageError: (cause) =>
              Effect.fail(
                new ReadError({
                  key,
                  providerId: input.providerId,
                  datasetId: input.datasetId,
                  cause,
                }),
              ),
          }),
        );
      };

      return DatasetReader.of({ read });
    }),
  );
}
