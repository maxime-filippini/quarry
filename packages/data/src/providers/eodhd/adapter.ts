import type { IsoDate, MarketDatasetRequest } from "@quarry/domain";
import { Effect, Match } from "effect";
import { EodhdClient } from "#/providers/eodhd/client.ts";
import type { EodhdError } from "#/providers/eodhd/errors.ts";
import type { EodhdSymbol } from "#/providers/eodhd/schemas.ts";
import {
  FetchAuthError,
  FetchDecodeError,
  type FetchError,
  FetchNotFoundError,
  FetchQuotaExceededError,
  FetchTransportError,
} from "#/providers/errors.ts";
import type { FetchPayload } from "#/providers/types.ts";

export const mapEodhdError = (error: EodhdError): FetchError =>
  Match.value(error).pipe(
    Match.tagsExhaustive({
      EodhdAuthError: (e) => new FetchAuthError({ provider: "eodhd", cause: e }),
      EodhdQuotaExceededError: (e) => new FetchQuotaExceededError({ provider: "eodhd", cause: e }),
      EodhdTickerNotFoundError: (e) =>
        new FetchNotFoundError({ provider: "eodhd", symbol: e.symbol }),
      EodhdDecodeError: (e) => new FetchDecodeError({ provider: "eodhd", cause: e }),
      EodhdTransportError: (e) =>
        new FetchTransportError({
          provider: "eodhd",
          ...(e.status !== undefined ? { status: e.status } : {}),
          cause: e,
        }),
    }),
  );

const fetchEodBars = (
  symbol: EodhdSymbol,
  { from, to }: { readonly from: IsoDate; readonly to: IsoDate },
): Effect.Effect<FetchPayload, FetchError, EodhdClient> =>
  Effect.gen(function* () {
    const client = yield* EodhdClient;
    const bars = yield* client.getEod({ symbol, from, to }).pipe(Effect.mapError(mapEodhdError));
    return {
      body: JSON.stringify(bars),
      contentType: "application/json",
      rowCount: bars.length,
    };
  });

export type EodhdFetchParams = {
  readonly symbol: EodhdSymbol;
  readonly request: MarketDatasetRequest;
};

// The adapter is responsible for fetching the data for each dataset
export const fetchFromEodhd = ({ symbol, request }: EodhdFetchParams) =>
  Match.value(request).pipe(
    Match.discriminatorsExhaustive("datasetId")({
      eod_prices: ({ params }) => fetchEodBars(symbol, params),
      fx_rate: ({ params }) => fetchEodBars(symbol, params),
    }),
  );
