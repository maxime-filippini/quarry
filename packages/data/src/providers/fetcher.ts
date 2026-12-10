import type { MarketDatasetRequest } from "@quarry/domain";
import { Context, Effect, Layer, Match } from "effect";
import { fetchFromEodhd } from "#/providers/eodhd/adapter.ts";
import { EodhdClient } from "#/providers/eodhd/client.ts";
import type { FetchError } from "#/providers/errors.ts";
import type { FetchPayload } from "#/providers/types.ts";
import type { ProviderTarget } from "#/symbols.ts";

export type FetchParams = {
  readonly target: ProviderTarget;
  readonly request: MarketDatasetRequest;
};

export interface FetcherImpl {
  readonly fetch: (params: FetchParams) => Effect.Effect<FetchPayload, FetchError>;
}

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
