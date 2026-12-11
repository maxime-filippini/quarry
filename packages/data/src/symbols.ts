import { AssetId } from "@quarry/domain";
import { Context, Data, Effect, Layer, Option, Schema, SchemaTransformation } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { ProviderId, ProviderTarget } from "#/providers/types.ts";

// Errors ----------------------------------------------------------------------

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

// Service ---------------------------------------------------------------------

export interface ProviderSymbolRepositoryImpl {
  readonly getSymbol: (
    assetId: AssetId,
    provider: ProviderId,
  ) => Effect.Effect<ProviderTarget, ProviderSymbolRepositoryError | AssetNotFoundForProviderError>;
}

export class ProviderSymbolRepository extends Context.Service<
  ProviderSymbolRepository,
  ProviderSymbolRepositoryImpl
>()("@quarry/data/symbols/ProviderSymbolRepository") {}

// Stored representation -------------------------------------------------------
//
// Codec between a `provider_symbols` row (Encoded) and `{ assetId, target }`
// (Type). The row is flat while the domain value nests the provider and symbol
// under `target`, so this needs an explicit transformation, not `encodeKeys`.

const StoredProviderSymbol = Schema.Struct({
  asset_id: Schema.String,
  provider_id: ProviderId,
  symbol: Schema.String,
}).pipe(
  Schema.decodeTo(
    Schema.Struct({ assetId: AssetId, target: ProviderTarget }),
    SchemaTransformation.transform({
      decode: (row) => ({
        assetId: row.asset_id,
        target: { providerId: row.provider_id, symbol: row.symbol },
      }),
      encode: ({ assetId, target }) => ({
        asset_id: assetId,
        provider_id: target.providerId,
        symbol: target.symbol,
      }),
    }),
  ),
);

// SQL implementation ----------------------------------------------------------

export const sqlProviderSymbolRepositoryLayer = Layer.effect(
  ProviderSymbolRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const findSymbol = SqlSchema.findOneOption({
      Request: Schema.Struct({
        assetId: AssetId,
        providerId: ProviderId,
      }),
      Result: StoredProviderSymbol,
      execute: ({ assetId, providerId }) => sql`
        SELECT asset_id, provider_id, symbol
        FROM provider_symbols
        WHERE asset_id = ${assetId} AND provider_id = ${providerId}
      `,
    });

    const getSymbol: ProviderSymbolRepositoryImpl["getSymbol"] = Effect.fn(
      "SqlProviderSymbolRepository.getSymbol",
    )(function* (assetId, providerId) {
      const row = yield* findSymbol({ assetId, providerId }).pipe(
        Effect.mapError((cause) => new ProviderSymbolRepositoryError({ cause })),
      );

      if (Option.isNone(row)) {
        return yield* new AssetNotFoundForProviderError({ assetId, providerId });
      }

      return row.value.target;
    });

    return ProviderSymbolRepository.of({ getSymbol });
  }),
);

// In-memory implementation ----------------------------------------------------

export type SymbolMappingEntry = {
  readonly assetId: AssetId;
  readonly target: ProviderTarget;
};

export const makeInMemoryProviderSymbolRepositoryLayer = (
  seed: ReadonlyArray<SymbolMappingEntry>,
) =>
  Layer.sync(ProviderSymbolRepository, () => {
    const store = new Map(seed.map((e) => [`${e.target.providerId}:${e.assetId}`, e.target]));

    const getSymbol: ProviderSymbolRepositoryImpl["getSymbol"] = Effect.fn(
      "InMemoryProviderSymbolRepository.getSymbol",
    )(function* (assetId, providerId) {
      const found = store.get(`${providerId}:${assetId}`);

      if (found !== undefined) {
        return found;
      }

      return yield* new AssetNotFoundForProviderError({ assetId, providerId });
    });

    return ProviderSymbolRepository.of({ getSymbol });
  });
