import { type Asset, AssetId, CashAsset, CurrencyFromCode, SecurityAsset } from "@quarry/domain";
import { Context, Data, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

// Errors ----------------------------------------------------------------------

export class AssetNotFoundError extends Data.TaggedError("AssetNotFoundError")<{
  readonly assetId: AssetId;
}> {}

export class AssetRepositoryError extends Data.TaggedError("AssetRepositoryError")<{
  readonly operation: "getById" | "getByIds" | "create" | "delete";
  readonly cause: unknown;
}> {}

export class AssetAlreadyExistsError extends Data.TaggedError("AssetAlreadyExistsError")<{
  readonly assetId: AssetId;
}> {}

// Service ---------------------------------------------------------------------

export interface AssetLookupResult {
  readonly found: ReadonlyMap<AssetId, Asset>;
  readonly missing: ReadonlyArray<AssetId>;
}

export interface AssetRepositoryImpl {
  readonly getById: (
    id: AssetId,
  ) => Effect.Effect<Asset, AssetNotFoundError | AssetRepositoryError>;
  readonly getByIds: (
    ids: ReadonlyArray<AssetId>,
  ) => Effect.Effect<AssetLookupResult, AssetRepositoryError>;
  readonly create: (
    asset: Asset,
  ) => Effect.Effect<Asset, AssetAlreadyExistsError | AssetRepositoryError>;
  readonly delete: (assetId: AssetId) => Effect.Effect<void, AssetRepositoryError>;
}

export class AssetRepository extends Context.Service<AssetRepository, AssetRepositoryImpl>()(
  "@quarry/data/assets/AssetRepository",
) {}

// Stored representation -------------------------------------------------------
//
// Codecs between an `assets` row (Encoded) and the domain `Asset` (Type). The
// row stores the currency as its ISO code under `quote_currency`. A cash row's
// `status` is NULL: it is dropped on decode (excess keys are ignored) and left
// out on encode, so the column defaults to NULL.

const StoredCashAsset = CashAsset.pipe(
  Schema.fieldsAssign({ quoteCurrency: CurrencyFromCode }),
  Schema.encodeKeys({ quoteCurrency: "quote_currency" }),
);

const StoredSecurityAsset = SecurityAsset.pipe(
  Schema.fieldsAssign({ quoteCurrency: CurrencyFromCode }),
  Schema.encodeKeys({ quoteCurrency: "quote_currency" }),
);

const StoredAsset = Schema.Union([StoredCashAsset, StoredSecurityAsset]);

// SQL implementation ----------------------------------------------------------

const SQL_IN_CHUNK_SIZE = 50;

/** Wraps any SQL or schema failure of `operation` into an `AssetRepositoryError`. */
const mapRepositoryError = (operation: AssetRepositoryError["operation"]) =>
  Effect.mapError((cause: unknown) => new AssetRepositoryError({ operation, cause }));

export const sqlAssetRepositoryLayer = Layer.effect(
  AssetRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const findAssetById = SqlSchema.findOneOption({
      Request: AssetId,
      Result: StoredAsset,
      execute: (id) =>
        sql`SELECT id, name, kind, quote_currency, status FROM assets WHERE id = ${id}`,
    });

    const findAssetsByIds = SqlSchema.findAll({
      Request: Schema.Array(AssetId),
      Result: StoredAsset,
      execute: (ids) =>
        sql`SELECT id, name, kind, quote_currency, status FROM assets WHERE ${sql.in("id", ids)}`,
    });

    /** Returns `Option.none` when an asset with the same id already exists. */
    const insertAsset = SqlSchema.findOneOption({
      Request: StoredAsset,
      Result: Schema.Struct({ id: AssetId }),
      execute: (row) =>
        sql`INSERT INTO assets ${sql.insert(row)} ON CONFLICT (id) DO NOTHING RETURNING id`,
    });

    const deleteAsset = SqlSchema.void({
      Request: AssetId,
      execute: (assetId) => sql`DELETE FROM assets WHERE id = ${assetId}`,
    });

    const create: AssetRepositoryImpl["create"] = Effect.fn("SqlAssetRepository.create")(
      function* (asset) {
        const inserted = yield* insertAsset(asset).pipe(mapRepositoryError("create"));

        if (Option.isNone(inserted)) {
          return yield* new AssetAlreadyExistsError({ assetId: asset.id });
        }

        return asset;
      },
    );

    const getById: AssetRepositoryImpl["getById"] = Effect.fn("SqlAssetRepository.getById")(
      function* (id) {
        const found = yield* findAssetById(id).pipe(mapRepositoryError("getById"));

        if (Option.isNone(found)) {
          return yield* new AssetNotFoundError({ assetId: id });
        }

        return found.value;
      },
    );

    const getByIds: AssetRepositoryImpl["getByIds"] = Effect.fn("SqlAssetRepository.getByIds")(
      function* (ids) {
        const uniqueIds = Array.from(new Set(ids));
        const found = new Map<AssetId, Asset>();

        if (uniqueIds.length === 0) {
          return { found, missing: [] };
        }

        for (let offset = 0; offset < uniqueIds.length; offset += SQL_IN_CHUNK_SIZE) {
          const chunk = uniqueIds.slice(offset, offset + SQL_IN_CHUNK_SIZE);
          const rows = yield* findAssetsByIds(chunk).pipe(mapRepositoryError("getByIds"));

          for (const row of rows) {
            const asset: Asset = row;
            found.set(asset.id, asset);
          }
        }

        const missing = uniqueIds.filter((id) => !found.has(id));
        return { found, missing };
      },
    );

    const delete_: AssetRepositoryImpl["delete"] = Effect.fn("SqlAssetRepository.delete")(
      function* (assetId) {
        return yield* deleteAsset(assetId).pipe(mapRepositoryError("delete"));
      },
    );

    return AssetRepository.of({ getById, getByIds, create, delete: delete_ });
  }),
);

// In-memory implementation ----------------------------------------------------

/**
 * In-memory `AssetRepository` for tests and scripts. Each build of the layer
 * starts from its own copy of `seed`, so writes never leak between provides
 * and the caller's map is never modified.
 *
 * Unlike the SQL schema, `delete` does not cascade to provider symbols: this
 * layer shares no state with `makeInMemoryProviderSymbolRepositoryLayer`, so a
 * deleted asset's symbols stay in that repository.
 */
export const makeInMemoryAssetRepositoryLayer = (seed: ReadonlyMap<AssetId, Asset>) =>
  Layer.sync(AssetRepository, () => {
    const store = new Map(seed);

    const create: AssetRepositoryImpl["create"] = Effect.fn("InMemoryAssetRepository.create")(
      function* (asset) {
        if (store.has(asset.id)) {
          return yield* new AssetAlreadyExistsError({ assetId: asset.id });
        }

        store.set(asset.id, asset);
        return asset;
      },
    );

    const getById: AssetRepositoryImpl["getById"] = Effect.fn("InMemoryAssetRepository.getById")(
      function* (id) {
        const asset = store.get(id);

        if (asset === undefined) {
          return yield* new AssetNotFoundError({ assetId: id });
        }

        return asset;
      },
    );

    const getByIds: AssetRepositoryImpl["getByIds"] = (ids) =>
      Effect.sync(() => {
        const found = new Map<AssetId, Asset>();
        const missing: Array<AssetId> = [];

        for (const id of new Set(ids)) {
          const asset = store.get(id);
          if (asset !== undefined) {
            found.set(id, asset);
          } else {
            missing.push(id);
          }
        }

        return { found, missing };
      });

    const delete_: AssetRepositoryImpl["delete"] = (id) =>
      Effect.sync(() => {
        store.delete(id);
      });

    return AssetRepository.of({ create, getById, getByIds, delete: delete_ });
  });
