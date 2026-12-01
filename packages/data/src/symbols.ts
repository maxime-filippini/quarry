import type { AssetId } from "@quarry/domain";
import { Context, Data, Effect, Layer } from "effect";
import type { EodhdSymbol } from "#/providers/eodhd/schemas.ts";

// NOTE: Union needs to match all supported providers.
// This target will be used by the fetcher next in the chain.
export type ProviderTarget = { readonly provider: "eodhd"; readonly symbol: EodhdSymbol };

export type ProviderId = ProviderTarget["provider"];

// Errors
export class AssetNotFoundForProviderError extends Data.TaggedError(
  "AssetNotFoundForProviderError",
)<{
  readonly assetId: AssetId;
  readonly providerId: ProviderId;
}> {}

export class ProviderSymbolRepositoryError extends Data.TaggedError(
  "ProviderSymbolRepositoryError",
)<{
  readonly cause: unknown;
}> {}

export type ProviderSymbolRepositoryImpl = {
  readonly getSymbol: (
    assetId: AssetId,
    provider: ProviderId,
  ) => Effect.Effect<ProviderTarget, ProviderSymbolRepositoryError | AssetNotFoundForProviderError>;
};

export class ProviderSymbolRepository extends Context.Service<
  ProviderSymbolRepository,
  ProviderSymbolRepositoryImpl
>()("@quarry/data/symbols/ProviderSymbolRepository") {}

export type SymbolMappingEntry = {
  readonly assetId: AssetId;
  readonly target: ProviderTarget;
};

export const makeInMemoryProviderSymbolRepository = (
  entries: ReadonlyArray<SymbolMappingEntry>,
) => {
  // Go from structured entries to the string map we need for lookup. Avoids
  // issues related to the specification, keeping type safety until we don't
  // need it anymore.
  const stringMap = new Map(
    entries.map((e) => [`${e.target.provider}:${e.assetId}`, e.target] as const),
  );

  const getSymbol: ProviderSymbolRepositoryImpl["getSymbol"] = (assetId, providerId) => {
    const found = stringMap.get(`${providerId}:${assetId}`);

    if (found !== undefined) {
      return Effect.succeed(found);
    }

    return Effect.fail(new AssetNotFoundForProviderError({ assetId, providerId }));
  };

  return Layer.succeed(ProviderSymbolRepository, ProviderSymbolRepository.of({ getSymbol }));
};
