import {
  type EodPricesSubject,
  type FxRateSubject,
  type IsoDate,
  type MarketDatasetSubject,
} from "@quarry/domain";
import { Context, Data, Effect, Match } from "effect";
import { ObjectStore, type StorageError } from "#/storage.ts";

// ---------------------------------------------------------------------------
// Ingestion errors (provider-agnostic)
// ---------------------------------------------------------------------------

export class IngestAuthError extends Data.TaggedError("IngestAuthError")<{
  readonly provider: string;
  readonly cause?: unknown;
}> {}

export class IngestQuotaExceededError extends Data.TaggedError("IngestQuotaExceededError")<{
  readonly provider: string;
  readonly cause?: unknown;
}> {}

export class IngestInvalidSymbolError extends Data.TaggedError("IngestInvalidSymbolError")<{
  readonly provider: string;
  readonly symbol: string;
  readonly cause?: unknown;
}> {}

export class IngestNotFoundError extends Data.TaggedError("IngestNotFoundError")<{
  readonly provider: string;
  readonly symbol: string;
}> {}

export class IngestDecodeError extends Data.TaggedError("IngestDecodeError")<{
  readonly provider: string;
  readonly cause?: unknown;
}> {}

export class IngestTransportError extends Data.TaggedError("IngestTransportError")<{
  readonly provider: string;
  readonly status?: number;
  readonly cause: unknown;
}> {}

/** Per-subject errors recorded in `IngestSummary.failed` without aborting the batch. */
export type IngestSoftError =
  | IngestInvalidSymbolError
  | IngestNotFoundError
  | IngestDecodeError
  | IngestTransportError;

/** Batch-wide fatal errors that abort ingestion immediately. */
export type IngestFatalError = IngestAuthError | IngestQuotaExceededError | StorageError;

export type IngestError = IngestSoftError | IngestFatalError;

export const isIngestSoftError = (error: IngestError): error is IngestSoftError => {
  switch (error._tag) {
    case "IngestInvalidSymbolError":
    case "IngestNotFoundError":
    case "IngestDecodeError":
    case "IngestTransportError":
      return true;
    case "IngestAuthError":
    case "IngestQuotaExceededError":
    case "StorageError":
      return false;
  }
};

// ---------------------------------------------------------------------------
// Shared ingestion types & batch runner
// ---------------------------------------------------------------------------

export type IngestPayload = {
  readonly body: string | Uint8Array;
  readonly contentType?: string;
  readonly rowCount: number;
};

export type IngestSuccess<Subject extends MarketDatasetSubject = MarketDatasetSubject> = {
  readonly _tag: "Succeeded";
  readonly subject: Subject;
  readonly key: string;
  readonly rowCount: number;
};

export type IngestFailure<Subject extends MarketDatasetSubject = MarketDatasetSubject> = {
  readonly _tag: "Failed";
  readonly subject: Subject;
  readonly error: IngestSoftError;
};

type IngestResult<Subject extends MarketDatasetSubject> =
  | IngestSuccess<Subject>
  | IngestFailure<Subject>;

export type IngestSummary<Subject extends MarketDatasetSubject = MarketDatasetSubject> = {
  readonly succeeded: ReadonlyArray<IngestSuccess<Subject>>;
  readonly failed: ReadonlyArray<IngestFailure<Subject>>;
};

export type DateRangeIngestParams<Subject extends MarketDatasetSubject> = {
  readonly subjects: ReadonlyArray<Subject>;
  readonly from: IsoDate;
  readonly to: IsoDate;
  readonly concurrency?: number;
};

const buildSummary = <Subject extends MarketDatasetSubject>(
  results: ReadonlyArray<IngestResult<Subject>>,
): IngestSummary<Subject> => {
  const succeeded: Array<IngestSuccess<Subject>> = [];
  const failed: Array<IngestFailure<Subject>> = [];
  for (const result of results) {
    Match.valueTags(result, {
      Succeeded: (r) => succeeded.push(r),
      Failed: (r) => failed.push(r),
    });
  }
  return { succeeded, failed };
};

export const ingestBatch = <Subject extends MarketDatasetSubject, R = never>({
  subjects,
  concurrency = 10,
  keyFor,
  fetch,
}: {
  readonly subjects: ReadonlyArray<Subject>;
  readonly concurrency?: number;
  readonly keyFor: (subject: Subject) => string;
  readonly fetch: (subject: Subject) => Effect.Effect<IngestPayload, IngestError, R>;
}): Effect.Effect<IngestSummary<Subject>, IngestFatalError, ObjectStore | R> =>
  Effect.gen(function* () {
    const store = yield* ObjectStore;

    const results = yield* Effect.forEach(
      subjects,
      (subject) =>
        Effect.gen(function* () {
          const payload = yield* fetch(subject);
          const key = keyFor(subject);
          yield* store.put(
            key,
            payload.body,
            payload.contentType !== undefined ? { contentType: payload.contentType } : undefined,
          );
          return {
            _tag: "Succeeded" as const,
            subject,
            key,
            rowCount: payload.rowCount,
          };
        }).pipe(
          Effect.catchIf(isIngestSoftError, (error): Effect.Effect<IngestFailure<Subject>> =>
            Effect.succeed({ _tag: "Failed", subject, error }),
          ),
        ),
      { concurrency },
    );

    return buildSummary(results);
  });

// ---------------------------------------------------------------------------
// Per-dataset ingester services (provider-agnostic)
// ---------------------------------------------------------------------------

export type DateRangeIngesterImpl<Subject extends MarketDatasetSubject> = {
  readonly ingest: (
    params: DateRangeIngestParams<Subject>,
  ) => Effect.Effect<IngestSummary<Subject>, IngestFatalError>;
};

export class EodPricesIngester extends Context.Service<
  EodPricesIngester,
  DateRangeIngesterImpl<EodPricesSubject>
>()("@quarry/data/ingestion/EodPricesIngester") {}

export class FxRateIngester extends Context.Service<
  FxRateIngester,
  DateRangeIngesterImpl<FxRateSubject>
>()("@quarry/data/ingestion/FxRateIngester") {}
