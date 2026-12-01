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
      expect(error.id).toBe("MISSING");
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
});
