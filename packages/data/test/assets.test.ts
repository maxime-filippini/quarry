import { type Asset, AssetId, CashAsset, currencyFromCode, SecurityAsset } from "@quarry/domain";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { AssetRepository, makeInMemoryAssetRepositoryLayer } from "#/assets.ts";

const decodeAssetId = Schema.decodeUnknownSync(AssetId);

const aapl = SecurityAsset.make({
  id: decodeAssetId("AAPL"),
  name: "Apple Inc.",
  quoteCurrency: currencyFromCode("USD"),
  kind: "equity",
  status: "active",
});

const eurCash = CashAsset.make({
  id: decodeAssetId("CASH:EUR"),
  name: "EUR Cash",
  quoteCurrency: currencyFromCode("EUR"),
  kind: "cash",
});

const repoLayer = makeInMemoryAssetRepositoryLayer(
  new Map<AssetId, Asset>([
    [aapl.id, aapl],
    [eurCash.id, eurCash],
  ]),
);

describe("AssetRepository (in-memory)", () => {
  it("returns the asset when present via getById", async () => {
    const asset = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* AssetRepository;
        return yield* repo.getById(aapl.id);
      }).pipe(Effect.provide(repoLayer)),
    );

    expect(asset).toEqual(aapl);
  });

  it("fails with AssetNotFoundError when missing via getById", async () => {
    const unknownId = decodeAssetId("MISSING");
    const error = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* AssetRepository;
        return yield* Effect.flip(repo.getById(unknownId));
      }).pipe(Effect.provide(repoLayer)),
    );

    expect(error._tag).toBe("AssetNotFoundError");
    if (error._tag === "AssetNotFoundError") {
      expect(error.assetId).toBe("MISSING");
    }
  });

  it("returns found map and deduped missing IDs via getByIds", async () => {
    const missingId = decodeAssetId("MISSING");
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* AssetRepository;
        return yield* repo.getByIds([aapl.id, missingId, eurCash.id, missingId, aapl.id]);
      }).pipe(Effect.provide(repoLayer)),
    );

    expect(result.found.get(aapl.id)).toEqual(aapl);
    expect(result.found.get(eurCash.id)).toEqual(eurCash);
    expect(result.found.size).toBe(2);
    expect(result.missing).toEqual([missingId]);
  });

  describe("create", () => {
    const nvda = SecurityAsset.make({
      id: decodeAssetId("NVDA"),
      name: "NVIDIA Corporation",
      quoteCurrency: currencyFromCode("USD"),
      kind: "equity",
      status: "active",
    });

    it("stores a new asset so getById returns it", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* AssetRepository;
          const created = yield* repo.create(nvda);
          const read = yield* repo.getById(nvda.id);
          return { created, read };
        }).pipe(Effect.provide(repoLayer)),
      );

      expect(result.created).toEqual(nvda);
      expect(result.read).toEqual(nvda);
    });

    it("fails with AssetAlreadyExistsError when the id is taken", async () => {
      const error = await Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* AssetRepository;
          return yield* Effect.flip(repo.create(aapl));
        }).pipe(Effect.provide(repoLayer)),
      );

      expect(error._tag).toBe("AssetAlreadyExistsError");
      if (error._tag === "AssetAlreadyExistsError") {
        expect(error.assetId).toBe("AAPL");
      }
    });

    it("starts every provide of the layer from the seed", async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* AssetRepository;
          yield* repo.create(nvda);
        }).pipe(Effect.provide(repoLayer)),
      );

      const error = await Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* AssetRepository;
          return yield* Effect.flip(repo.getById(nvda.id));
        }).pipe(Effect.provide(repoLayer)),
      );

      expect(error._tag).toBe("AssetNotFoundError");
    });

    it("does not modify the seed map", async () => {
      const seed = new Map<AssetId, Asset>([[aapl.id, aapl]]);

      await Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* AssetRepository;
          yield* repo.create(nvda);
        }).pipe(Effect.provide(makeInMemoryAssetRepositoryLayer(seed))),
      );

      expect([...seed.keys()]).toEqual([aapl.id]);
    });
  });

  describe("delete", () => {
    it("removes the asset so getById no longer finds it", async () => {
      const error = await Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* AssetRepository;
          yield* repo.delete(aapl.id);
          return yield* Effect.flip(repo.getById(aapl.id));
        }).pipe(Effect.provide(repoLayer)),
      );

      expect(error._tag).toBe("AssetNotFoundError");
    });

    it("succeeds when the asset does not exist", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* AssetRepository;
          yield* repo.delete(decodeAssetId("MISSING"));
          return yield* repo.getByIds([aapl.id, eurCash.id]);
        }).pipe(Effect.provide(repoLayer)),
      );

      expect(result.found.size).toBe(2);
    });

    it("starts every provide of the layer from the seed", async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* AssetRepository;
          yield* repo.delete(aapl.id);
        }).pipe(Effect.provide(repoLayer)),
      );

      const asset = await Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* AssetRepository;
          return yield* repo.getById(aapl.id);
        }).pipe(Effect.provide(repoLayer)),
      );

      expect(asset).toEqual(aapl);
    });
  });
});
