import { Context, Effect, Layer, Match } from "effect";
import { type ProviderTarget } from "../symbols.ts";
import { type MarketDatasetRequest } from "@quarry/domain";
import { type FetchPayload } from "./types.ts";
import { type FetchError } from "./errors.ts";
import { EodhdClient } from "./eodhd/client.ts";
import { fetchFromEodhd } from "./eodhd/adapter.ts";

type FetchParams = {
  readonly target: ProviderTarget;
  readonly request: MarketDatasetRequest;
};

type FetcherImpl = {
  readonly fetch: (params: FetchParams) => Effect.Effect<FetchPayload, FetchError>;
};

export class Fetcher extends Context.Service<Fetcher, FetcherImpl>()(
  "@quarry/data/providers/fetcher/Fetcher",
) {
  static readonly layer = Layer.effect(
    Fetcher,
    Effect.gen(function* () {
      const eodhdClient = yield* EodhdClient;

      // The fetch function delegates to the adapters
      const fetch: FetcherImpl["fetch"] = (params) => {
        return Match.value(params.target).pipe(
          Match.discriminatorsExhaustive("provider")({
            eodhd: (t) =>
              fetchFromEodhd({
                symbol: t.symbol,
                request: params.request,
              })
                // We provide all the required services
                .pipe(Effect.provideService(EodhdClient, eodhdClient)),
          }),
        );
      };
      return Fetcher.of({ fetch });
    }),
  );
}
