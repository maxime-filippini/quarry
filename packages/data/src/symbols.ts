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
  readonly operation: "getSymbol" | "create";
  readonly cause: unknown;
}> {}

export class ProviderSymbolConflictError extends Data.TaggedError("ProviderSymbolConflictError")<{
  readonly assetId: AssetId;
  readonly target: ProviderTarget;
}> {}

// Service ---------------------------------------------------------------------

export interface ProviderSymbolRepositoryImpl {
  readonly create: (
    assetId: AssetId,
    target: ProviderTarget,
  ) => Effect.Effect<ProviderTarget, ProviderSymbolRepositoryError | ProviderSymbolConflictError>;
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

    const insertSymbol = SqlSchema.findOneOption({
      Request: StoredProviderSymbol,
      Result: StoredProviderSymbol,
      execute: (row) => sql`
        INSERT INTO provider_symbols
        ${sql.insert(row)}
        ON CONFLICT DO NOTHING
        RETURNING asset_id, provider_id, symbol
      `,
    });

    // Members
    const create: ProviderSymbolRepositoryImpl["create"] = Effect.fn(
      "SqlProviderSymbolRepository.create",
    )(function* (assetId, target) {
      const inserted = yield* insertSymbol({ assetId, target }).pipe(
        Effect.mapError(
          (cause) => new ProviderSymbolRepositoryError({ operation: "create", cause }),
        ),
      );

      // Case where nothing was inserted, i.e. there was a conflict
      if (Option.isNone(inserted)) {
        return yield* new ProviderSymbolConflictError({ assetId, target });
      }

      return inserted.value.target;
    });

    const getSymbol: ProviderSymbolRepositoryImpl["getSymbol"] = Effect.fn(
      "SqlProviderSymbolRepository.getSymbol",
    )(function* (assetId, providerId) {
      const row = yield* findSymbol({ assetId, providerId }).pipe(
        Effect.mapError(
          (cause) => new ProviderSymbolRepositoryError({ operation: "getSymbol", cause }),
        ),
      );

      if (Option.isNone(row)) {
        return yield* new AssetNotFoundForProviderError({ assetId, providerId });
      }

      return row.value.target;
    });

    return ProviderSymbolRepository.of({ create, getSymbol });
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
    const symbolOwners = new Map(
      seed.map((e) => [`${e.target.providerId}:${e.target.symbol}`, e.assetId]),
    );

    const create: ProviderSymbolRepositoryImpl["create"] = Effect.fn(
      "InMemoryProviderSymbolRepository.create",
    )(function* (assetId, target) {
      const key = `${target.providerId}:${assetId}`;

      if (store.has(key)) {
        return yield* new ProviderSymbolConflictError({ assetId, target });
      }

      const symbolKey = `${target.providerId}:${target.symbol}`;

      if (symbolOwners.has(symbolKey)) {
        return yield* new ProviderSymbolConflictError({ assetId, target });
      }

      store.set(key, target);
      symbolOwners.set(symbolKey, assetId);

      return target;
    });

    const getSymbol: ProviderSymbolRepositoryImpl["getSymbol"] = Effect.fn(
      "InMemoryProviderSymbolRepository.getSymbol",
    )(function* (assetId, providerId) {
      const found = store.get(`${providerId}:${assetId}`);

      if (found !== undefined) {
        return found;
      }

      return yield* new AssetNotFoundForProviderError({ assetId, providerId });
    });

    return ProviderSymbolRepository.of({ create, getSymbol });
  });
