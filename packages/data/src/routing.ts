/*
  This module orchestrates the routing from (asset, dataset) to canonical
  provider.
*/

import type { Asset, AssetId, MarketDatasetId } from "@quarry/domain";
import { Context, Data, Effect, Layer } from "effect";
import type { ProviderId } from "#/symbols.ts";

// Routing errors

export class ProviderRouteNotFoundError extends Data.TaggedError("ProviderRouteNotFoundError")<{
  readonly assetId: AssetId;
  readonly datasetId: MarketDatasetId;
}> {}

export class RouterError extends Data.TaggedError("RouterError")<{
  readonly operation: string;
  readonly cause: unknown;
}> {}

// Router interface
export type DatasetRouterImpl = {
  readonly resolve: (
    asset: Asset,
    datasetId: MarketDatasetId,
  ) => Effect.Effect<ProviderId, ProviderRouteNotFoundError | RouterError>;
};

export class DatasetRouter extends Context.Service<DatasetRouter, DatasetRouterImpl>()(
  "@quarry/data/router/DatasetRouter",
) {}

// Local router implementation
export type InMemoryRouterOverride = {
  readonly assetId: AssetId;
  readonly datasetId: MarketDatasetId;
  readonly providerId: ProviderId;
};

export type InMemoryRouterConfig = {
  readonly defaultProviders: Partial<Record<MarketDatasetId, ProviderId>>;
  readonly overrides?: ReadonlyArray<InMemoryRouterOverride>;
};

export const makeInMemoryRouter = (config: InMemoryRouterConfig) => {
  const overrideMap = new Map(
    (config.overrides ?? []).map(
      (entry) => [`${entry.assetId}:${entry.datasetId}`, entry.providerId] as const,
    ),
  );

  const resolve: DatasetRouterImpl["resolve"] = (asset, datasetId) => {
    const provider =
      overrideMap.get(`${asset.id}:${datasetId}`) ?? config.defaultProviders[datasetId];

    if (provider !== undefined) {
      return Effect.succeed(provider);
    }

    return Effect.fail(new ProviderRouteNotFoundError({ assetId: asset.id, datasetId }));
  };

  return Layer.succeed(DatasetRouter, DatasetRouter.of({ resolve }));
};
