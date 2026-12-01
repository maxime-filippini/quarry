import { Effect, Match } from "effect";
import { EodhdSymbol } from "./schemas.ts";
import { IsoDate, MarketDatasetRequest } from "@quarry/domain";
import { EodhdClient } from "./client.ts";
import { EodhdError } from "./errors.ts";
import {
  FetchAuthError,
  FetchDecodeError,
  type FetchError,
  FetchNotFoundError,
  FetchQuotaExceededError,
  FetchTransportError,
} from "#/providers/errors.ts";
import type { FetchPayload } from "#/providers/types.ts";

export const mapEodhdError = (error: EodhdError): FetchError => {
  switch (error._tag) {
    case "EodhdAuthError":
      return new FetchAuthError({ provider: "eodhd", cause: error });
    case "EodhdQuotaExceededError":
      return new FetchQuotaExceededError({ provider: "eodhd", cause: error });
    case "EodhdTickerNotFoundError":
      return new FetchNotFoundError({ provider: "eodhd", symbol: error.symbol });
    case "EodhdDecodeError":
      return new FetchDecodeError({ provider: "eodhd", cause: error });
    case "EodhdTransportError":
      return new FetchTransportError({
        provider: "eodhd",
        ...(error.status !== undefined ? { status: error.status } : {}),
        cause: error,
      });
  }
};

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

type FetchParams = {
  symbol: EodhdSymbol;
  request: MarketDatasetRequest;
};

// The adapter is responsible for fetching the data for each dataset
export const fetchFromEodhd = (params_: FetchParams) => {
  return Match.value(params_.request).pipe(
    Match.discriminatorsExhaustive("datasetId")({
      eod_prices: ({ params }) =>
        fetchEodBars(params_.symbol, { from: params.from, to: params.to }),
      fx_rate: ({ params }) => fetchEodBars(params_.symbol, { from: params.from, to: params.to }),
    }),
  );
};
