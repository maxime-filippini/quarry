import { DailyEodTarget, IsoDate, marketDatasetKey } from "@quarry/domain";
import { Context, Effect, Layer, Match, Schema } from "effect";
import { ObjectStore } from "#/storage.ts";
import { EodhdClient } from "#/providers/eodhd/client.ts";
import { EodhdFatalError, EodhdInvalidSymbolError, EodhdSoftError } from "./errors.ts";
import { EodhdSymbol } from "./schemas.ts";

type EodhdIngestSuccess = {
  readonly _tag: "Succeeded";
  readonly target: DailyEodTarget;
  readonly key: string;
  readonly rowCount: number;
};

type EodhdIngestFailure = {
  readonly _tag: "Failed";
  readonly target: DailyEodTarget;
  readonly error: EodhdSoftError;
};

type EodhdIngestResult = EodhdIngestSuccess | EodhdIngestFailure;

type EodhdIngestSummary = {
  succeeded: ReadonlyArray<EodhdIngestSuccess>;
  failed: ReadonlyArray<EodhdIngestFailure>;
};

type EodhdIngesterParams = {
  readonly targets: ReadonlyArray<DailyEodTarget>;
  readonly from: IsoDate;
  readonly to: IsoDate;
  readonly concurrency?: number;
};

type EodhdIngesterImpl = {
  readonly ingestEod: (
    params: EodhdIngesterParams,
  ) => Effect.Effect<EodhdIngestSummary, EodhdFatalError>;
};

const ingestOne = (
  client: EodhdClient["Service"],
  store: ObjectStore["Service"],
  target: DailyEodTarget,
  from: IsoDate,
  to: IsoDate,
): Effect.Effect<EodhdIngestResult, EodhdFatalError> => {
  // A soft error still goes to the success channel, with type EodhdIngestFailure
  const toFailed = (error: EodhdSoftError): Effect.Effect<EodhdIngestFailure> =>
    Effect.succeed({ _tag: "Failed", target, error });

  return Effect.gen(function* () {
    // We decode the ID of the asset in the target using the EodhdSymbol schema,
    // returning an effect whose error channel we map to the custom error
    const symbol = yield* Schema.decodeUnknownEffect(EodhdSymbol)(target.asset.id).pipe(
      Effect.mapError((cause) => new EodhdInvalidSymbolError({ assetId: target.asset.id, cause })),
    );

    // Make the request and get the data
    const bars = yield* client.getEod({ symbol, from, to });

    const key = `raw/eodhd/${marketDatasetKey(target)}.json`;

    // Write to the store
    yield* store.put(key, JSON.stringify(bars), { contentType: "application/json" });

    return {
      _tag: "Succeeded" as const,
      target,
      key,
      rowCount: bars.length,
    };
  }).pipe(
    // We catch all soft errors, only leaving fatal errors to be managed outside
    Effect.catchTags({
      EodhdInvalidSymbolError: toFailed,
      EodhdTickerNotFoundError: toFailed,
      EodhdDecodeError: toFailed,
      EodhdTransportError: toFailed,
    }),
  );
};

const buildIngestionSummary = (results: ReadonlyArray<EodhdIngestResult>): EodhdIngestSummary => {
  const succeeded: Array<EodhdIngestSuccess> = [];
  const failed: Array<EodhdIngestFailure> = [];
  for (const result of results) {
    Match.valueTags(result, {
      Succeeded: (r) => succeeded.push(r),
      Failed: (r) => failed.push(r),
    });
  }
  return { succeeded, failed };
};

export class EodhdIngester extends Context.Service<EodhdIngester, EodhdIngesterImpl>()(
  "@quarry/data/providers/eodhd/ingestion/EodhdIngester",
) {
  static readonly layer = Layer.effect(EodhdIngester)(
    Effect.gen(function* () {
      const store = yield* ObjectStore;
      const client = yield* EodhdClient;

      const ingestEod = Effect.fn("EodhdIngester.ingestEod")(function* ({
        targets,
        from,
        to,
        concurrency,
      }: EodhdIngesterParams) {
        const results = yield* Effect.forEach(
          targets,
          (target) => ingestOne(client, store, target, from, to),
          { concurrency: concurrency ?? 10 },
        );
        return buildIngestionSummary(results);
      });

      return EodhdIngester.of({ ingestEod });
    }),
  );
}
