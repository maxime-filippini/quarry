import { AssetId } from "@quarry/domain";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { EodhdSymbol } from "#/providers/eodhd/schemas.ts";
import { makeInMemoryProviderSymbolRepositoryLayer, ProviderSymbolRepository } from "#/symbols.ts";

const decodeAssetId = Schema.decodeUnknownSync(AssetId);
const decodeEodhdSymbol = Schema.decodeUnknownSync(EodhdSymbol);

const aaplId = decodeAssetId("AAPL");
const msftId = decodeAssetId("MSFT");
const aaplSymbol = decodeEodhdSymbol("AAPL.US");

const repoLayer = makeInMemoryProviderSymbolRepositoryLayer([
  { assetId: aaplId, target: { providerId: "eodhd", symbol: aaplSymbol } },
]);

describe("ProviderSymbolRepository (in-memory)", () => {
  it("returns the typed provider target when mapped", async () => {
    const target = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* ProviderSymbolRepository;
        return yield* repo.getSymbol(aaplId, "eodhd");
      }).pipe(Effect.provide(repoLayer)),
    );

    expect(target).toEqual({ providerId: "eodhd", symbol: "AAPL.US" });
  });

  it("fails with AssetNotFoundForProviderError when unmapped", async () => {
    const error = await Effect.runPromise(
      Effect.gen(function* () {
        const repo = yield* ProviderSymbolRepository;
        return yield* Effect.flip(repo.getSymbol(msftId, "eodhd"));
      }).pipe(Effect.provide(repoLayer)),
    );

    expect(error._tag).toBe("AssetNotFoundForProviderError");
    if (error._tag === "AssetNotFoundForProviderError") {
      expect(error.assetId).toBe("MSFT");
      expect(error.providerId).toBe("eodhd");
    }
  });

  describe("create", () => {
    const msftTarget = { providerId: "eodhd", symbol: decodeEodhdSymbol("MSFT.US") } as const;

    it("stores a new target so getSymbol returns it", async () => {
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* ProviderSymbolRepository;
          const created = yield* repo.create(msftId, msftTarget);
          const read = yield* repo.getSymbol(msftId, "eodhd");
          return { created, read };
        }).pipe(Effect.provide(repoLayer)),
      );

      expect(result.created).toEqual(msftTarget);
      expect(result.read).toEqual(msftTarget);
    });

    it("fails with ProviderSymbolConflictError when the asset already has a symbol for the provider", async () => {
      const otherTarget = { providerId: "eodhd", symbol: decodeEodhdSymbol("APPLE.US") } as const;

      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* ProviderSymbolRepository;
          const error = yield* Effect.flip(repo.create(aaplId, otherTarget));
          const stored = yield* repo.getSymbol(aaplId, "eodhd");
          return { error, stored };
        }).pipe(Effect.provide(repoLayer)),
      );

      expect(result.error._tag).toBe("ProviderSymbolConflictError");
      if (result.error._tag === "ProviderSymbolConflictError") {
        expect(result.error.assetId).toBe("AAPL");
        expect(result.error.target).toEqual(otherTarget);
      }
      expect(result.stored.symbol).toBe("AAPL.US");
    });

    it("fails with ProviderSymbolConflictError when another asset already uses the symbol", async () => {
      const takenTarget = { providerId: "eodhd", symbol: aaplSymbol } as const;

      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* ProviderSymbolRepository;
          const error = yield* Effect.flip(repo.create(msftId, takenTarget));
          // The failed create must not have written anything for MSFT
          const lookup = yield* Effect.flip(repo.getSymbol(msftId, "eodhd"));
          return { error, lookup };
        }).pipe(Effect.provide(repoLayer)),
      );

      expect(result.error._tag).toBe("ProviderSymbolConflictError");
      if (result.error._tag === "ProviderSymbolConflictError") {
        expect(result.error.assetId).toBe("MSFT");
      }
      expect(result.lookup._tag).toBe("AssetNotFoundForProviderError");
    });

    it("starts every provide of the layer from the seed", async () => {
      await Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* ProviderSymbolRepository;
          yield* repo.create(msftId, msftTarget);
        }).pipe(Effect.provide(repoLayer)),
      );

      const error = await Effect.runPromise(
        Effect.gen(function* () {
          const repo = yield* ProviderSymbolRepository;
          return yield* Effect.flip(repo.getSymbol(msftId, "eodhd"));
        }).pipe(Effect.provide(repoLayer)),
      );

      expect(error._tag).toBe("AssetNotFoundForProviderError");
    });
  });
});
