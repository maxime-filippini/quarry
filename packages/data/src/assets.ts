import type { Asset, AssetId } from "@quarry/domain";
import { Context, Data, Effect, Layer } from "effect";

export class AssetNotFoundError extends Data.TaggedError("AssetNotFoundError")<{
  readonly id: AssetId;
}> {}

export class AssetRepositoryError extends Data.TaggedError("AssetRepositoryError")<{
  readonly operation: "getById" | "getByIds";
  readonly cause: unknown;
}> {}

export type AssetLookupResult = {
  readonly found: ReadonlyMap<AssetId, Asset>;
  readonly missing: ReadonlyArray<AssetId>;
};

export type AssetRepositoryImpl = {
  readonly getById: (
    id: AssetId,
  ) => Effect.Effect<Asset, AssetNotFoundError | AssetRepositoryError>;
  readonly getByIds: (
    ids: ReadonlyArray<AssetId>,
  ) => Effect.Effect<AssetLookupResult, AssetRepositoryError>;
};

export class AssetRepository extends Context.Service<AssetRepository, AssetRepositoryImpl>()(
  "@quarry/data/assets/AssetRepository",
) {}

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
