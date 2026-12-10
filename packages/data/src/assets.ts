import {
  type Asset,
  AssetId,
  AssetStatus,
  CashAsset,
  CurrencyFromCode,
  SecurityAsset,
} from "@quarry/domain";
import { Context, Data, Effect, Layer, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";

const SQL_IN_CHUNK_SIZE = 50;

const CashAssetRow = Schema.Struct({
  id: AssetId,
  name: Schema.NonEmptyString,
  kind: Schema.Literal("cash"),
  quote_currency: CurrencyFromCode,
  status: Schema.Null,
});

const SecurityAssetRow = Schema.Struct({
  id: AssetId,
  name: Schema.NonEmptyString,
  kind: Schema.Literals(["equity", "etf"]),
  quote_currency: CurrencyFromCode,
  status: AssetStatus,
});

const AssetRow = Schema.Union([CashAssetRow, SecurityAssetRow]);
type AssetRow = typeof AssetRow.Type;

const assetFromRow = (row: AssetRow): Asset =>
  row.kind === "cash"
    ? CashAsset.make({
        id: row.id,
        name: row.name,
        quoteCurrency: row.quote_currency,
        kind: "cash",
      })
    : SecurityAsset.make({
        id: row.id,
        name: row.name,
        quoteCurrency: row.quote_currency,
        kind: row.kind,
        status: row.status,
      });

export class AssetNotFoundError extends Data.TaggedError("AssetNotFoundError")<{
  readonly id: AssetId;
}> {}

export class AssetRepositoryError extends Data.TaggedError("AssetRepositoryError")<{
  readonly operation: "getById" | "getByIds";
  readonly cause: unknown;
}> {}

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
}

export class AssetRepository extends Context.Service<AssetRepository, AssetRepositoryImpl>()(
  "@quarry/data/assets/AssetRepository",
) {}

export const sqlAssetRepositoryLayer = Layer.effect(
  AssetRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const findAssetById = SqlSchema.findOneOption({
      Request: AssetId,
      Result: AssetRow,
      execute: (id) =>
        sql`SELECT id, name, kind, quote_currency, status FROM assets WHERE id = ${id}`,
    });

    const findAssetsByIds = SqlSchema.findAll({
      Request: Schema.Array(AssetId),
      Result: AssetRow,
      execute: (ids) =>
        sql`SELECT id, name, kind, quote_currency, status FROM assets WHERE ${sql.in("id", ids)}`,
    });

    const getById: AssetRepositoryImpl["getById"] = Effect.fn("SqlAssetRepository.getById")(
      function* (id) {
        const row = yield* findAssetById(id).pipe(
          Effect.mapError((cause) => new AssetRepositoryError({ operation: "getById", cause })),
        );

        if (Option.isNone(row)) {
          return yield* new AssetNotFoundError({ id });
        }

        return assetFromRow(row.value);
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
          const rows = yield* findAssetsByIds(chunk).pipe(
            Effect.mapError((cause) => new AssetRepositoryError({ operation: "getByIds", cause })),
          );

          for (const row of rows) {
            const asset = assetFromRow(row);
            found.set(asset.id, asset);
          }
        }

        const missing = uniqueIds.filter((id) => !found.has(id));
        return { found, missing };
      },
    );

    return AssetRepository.of({ getById, getByIds });
  }),
);

export const makeInMemoryAssetRepositoryLayer = (map: ReadonlyMap<AssetId, Asset>) => {
  const getById: AssetRepositoryImpl["getById"] = (id) => {
    const found = map.get(id);
    return found !== undefined
      ? Effect.succeed(found)
      : Effect.fail(new AssetNotFoundError({ id }));
  };

  const getByIds: AssetRepositoryImpl["getByIds"] = (ids) =>
    Effect.sync(() => {
      const found = new Map<AssetId, Asset>();
      const missing: Array<AssetId> = [];

      for (const id of new Set(ids)) {
        const asset = map.get(id);
        if (asset !== undefined) {
          found.set(id, asset);
        } else {
          missing.push(id);
        }
      }

      return { found, missing };
    });

  return Layer.succeed(AssetRepository, AssetRepository.of({ getById, getByIds }));
};
