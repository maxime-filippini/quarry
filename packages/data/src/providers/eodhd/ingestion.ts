import { type IsoDate, marketDatasetKey } from "@quarry/domain";
import { Effect, Layer, Schema } from "effect";
import {
  EodPricesIngester,
  FxRateIngester,
  IngestAuthError,
  ingestBatch,
  IngestDecodeError,
  type IngestError,
  IngestInvalidSymbolError,
  IngestNotFoundError,
  type IngestPayload,
  IngestQuotaExceededError,
  IngestTransportError,
} from "#/ingestion.ts";
import { EodhdClient } from "#/providers/eodhd/client.ts";
import type { EodhdError } from "#/providers/eodhd/errors.ts";
import { EodhdSymbol, fxPairToEodhdSymbol } from "#/providers/eodhd/schemas.ts";
import { ObjectStore } from "#/storage.ts";

const PROVIDER = "eodhd";

const mapEodhdError = (error: EodhdError): IngestError => {
  switch (error._tag) {
    case "EodhdAuthError":
      return new IngestAuthError({ provider: PROVIDER, cause: error });
    case "EodhdQuotaExceededError":
      return new IngestQuotaExceededError({ provider: PROVIDER, cause: error });
    case "EodhdTickerNotFoundError":
      return new IngestNotFoundError({ provider: PROVIDER, symbol: error.symbol });
    case "EodhdDecodeError":
      return new IngestDecodeError({ provider: PROVIDER, cause: error });
    case "EodhdTransportError":
      return new IngestTransportError({
        provider: PROVIDER,
        ...(error.status !== undefined ? { status: error.status } : {}),
        cause: error,
      });
  }
};

const fetchEodBars = (
  symbol: EodhdSymbol,
  { from, to }: { readonly from: IsoDate; readonly to: IsoDate },
): Effect.Effect<IngestPayload, IngestError, EodhdClient> =>
  Effect.gen(function* () {
    const client = yield* EodhdClient;
    const bars = yield* client.getEod({ symbol, from, to }).pipe(Effect.mapError(mapEodhdError));
    return {
      body: JSON.stringify(bars),
      contentType: "application/json",
      rowCount: bars.length,
    };
  });

export const eodhdEodPricesIngesterLayer = Layer.effect(
  EodPricesIngester,
  Effect.gen(function* () {
    const ctx = yield* Effect.context<ObjectStore | EodhdClient>();

    return EodPricesIngester.of({
      ingest: ({ subjects, from, to, concurrency }) =>
        ingestBatch({
          subjects,
          concurrency,
          keyFor: (subject) => `raw/${PROVIDER}/${marketDatasetKey("eod_prices", subject)}.json`,
          fetch: (subject) =>
            Effect.gen(function* () {
              const symbol = yield* Schema.decodeUnknownEffect(EodhdSymbol)(subject.id).pipe(
                Effect.mapError(
                  (cause) =>
                    new IngestInvalidSymbolError({
                      provider: PROVIDER,
                      symbol: subject.id,
                      cause,
                    }),
                ),
              );
              return yield* fetchEodBars(symbol, { from, to });
            }),
        }).pipe(Effect.provideContext(ctx), Effect.withSpan("eodhd.ingest.eod_prices")),
    });
  }),
);

export const eodhdFxRateIngesterLayer = Layer.effect(
  FxRateIngester,
  Effect.gen(function* () {
    const ctx = yield* Effect.context<ObjectStore | EodhdClient>();

    return FxRateIngester.of({
      ingest: ({ subjects, from, to, concurrency }) =>
        ingestBatch({
          subjects,
          concurrency,
          keyFor: (subject) => `raw/${PROVIDER}/${marketDatasetKey("fx_rate", subject)}.json`,
          fetch: (subject) => fetchEodBars(fxPairToEodhdSymbol(subject), { from, to }),
        }).pipe(Effect.provideContext(ctx), Effect.withSpan("eodhd.ingest.fx_rate")),
    });
  }),
);
