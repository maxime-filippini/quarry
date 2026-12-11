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
});
