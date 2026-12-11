/*
  This module orchestrates the routing from (asset, dataset) to canonical
  provider.
*/

import { type Asset, AssetId, type FxPair, MarketDatasetId } from "@quarry/domain";
import { Context, Data, Effect, Layer, Match, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { fxPairToEodhdSymbol } from "#/providers/eodhd/schemas.ts";
import { ProviderId, type ProviderTarget } from "#/providers/types.ts";

// Errors ----------------------------------------------------------------------

export class ProviderRouteNotFoundError extends Data.TaggedError("ProviderRouteNotFoundError")<{
  readonly assetId: AssetId;
  readonly datasetId: MarketDatasetId;
}> {}

export class RouterError extends Data.TaggedError("RouterError")<{
  readonly operation: string;
  readonly cause: unknown;
}> {}

// Service ---------------------------------------------------------------------

export interface DatasetRouterImpl {
  readonly resolve: (
    asset: Asset,
    datasetId: MarketDatasetId,
  ) => Effect.Effect<ProviderId, ProviderRouteNotFoundError | RouterError>;
}

export class DatasetRouter extends Context.Service<DatasetRouter, DatasetRouterImpl>()(
  "@quarry/data/router/DatasetRouter",
) {}

// FX routing ------------------------------------------------------------------

/** FX pairs are currently routed directly to EODHD rather than resolved per-asset in SQL. */
export const FX_RATE_PROVIDER_ID: ProviderId = "eodhd";

export const resolveFxProvider = (_pair: FxPair): ProviderId => FX_RATE_PROVIDER_ID;

export const resolveFxProviderTarget = (pair: FxPair, provider: ProviderId): ProviderTarget =>
  Match.value(provider).pipe(
    Match.when("eodhd", () => ({
      providerId: "eodhd" as const,
      symbol: fxPairToEodhdSymbol(pair),
    })),
    Match.exhaustive,
  );

// SQL implementation ----------------------------------------------------------

const RouteRow = Schema.Struct({
  provider_id: ProviderId,
});

export const sqlDatasetRouterLayer = Layer.effect(
  DatasetRouter,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const findRoute = SqlSchema.findOneOption({
      Request: Schema.Struct({
        assetId: AssetId,
        datasetId: MarketDatasetId,
      }),
      Result: RouteRow,
      execute: ({ assetId, datasetId }) => sql`
        SELECT provider_id
        FROM (
          SELECT provider_id, 1 AS priority
          FROM dataset_route_overrides
          WHERE asset_id = ${assetId} AND dataset_id = ${datasetId}
          UNION ALL
          SELECT provider_id, 2 AS priority
          FROM dataset_default_routes
          WHERE dataset_id = ${datasetId}
        )
        ORDER BY priority ASC
        LIMIT 1
      `,
    });

    const resolve: DatasetRouterImpl["resolve"] = Effect.fn("SqlDatasetRouter.resolve")(
      function* (asset, datasetId) {
        const row = yield* findRoute({ assetId: asset.id, datasetId }).pipe(
          Effect.mapError((cause) => new RouterError({ operation: "resolve", cause })),
        );

        if (Option.isNone(row)) {
          return yield* new ProviderRouteNotFoundError({ assetId: asset.id, datasetId });
        }

        return row.value.provider_id;
      },
    );

    return DatasetRouter.of({ resolve });
  }),
);

// In-memory implementation ----------------------------------------------------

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
