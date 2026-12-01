import { AssetId, currencyFromCode, SecurityAsset } from "@quarry/domain";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { DatasetRouter, makeInMemoryRouter } from "#/routing.ts";

const decodeAssetId = Schema.decodeUnknownSync(AssetId);

const aapl = SecurityAsset.make({
  id: decodeAssetId("AAPL"),
  name: "Apple Inc.",
  quoteCurrency: currencyFromCode("USD"),
  kind: "equity",
  status: "active",
});

describe("DatasetRouter (in-memory)", () => {
  it("resolves via defaultProviders when no override exists", async () => {
    const layer = makeInMemoryRouter({
      defaultProviders: { eod_prices: "eodhd" },
    });

    const provider = await Effect.runPromise(
      Effect.gen(function* () {
        const router = yield* DatasetRouter;
        return yield* router.resolve(aapl, "eod_prices");
      }).pipe(Effect.provide(layer)),
    );

    expect(provider).toBe("eodhd");
  });

  it("resolves via per-asset override even when no defaultProvider exists", async () => {
    const layer = makeInMemoryRouter({
      defaultProviders: {},
      overrides: [{ assetId: aapl.id, datasetId: "eod_prices", providerId: "eodhd" }],
    });

    const provider = await Effect.runPromise(
      Effect.gen(function* () {
        const router = yield* DatasetRouter;
        return yield* router.resolve(aapl, "eod_prices");
      }).pipe(Effect.provide(layer)),
    );

    expect(provider).toBe("eodhd");
  });

  it("fails with ProviderRouteNotFoundError when neither override nor default matches", async () => {
    const layer = makeInMemoryRouter({
      defaultProviders: { eod_prices: "eodhd" },
    });

    const error = await Effect.runPromise(
      Effect.gen(function* () {
        const router = yield* DatasetRouter;
        return yield* Effect.flip(router.resolve(aapl, "fx_rate"));
      }).pipe(Effect.provide(layer)),
    );

    expect(error._tag).toBe("ProviderRouteNotFoundError");
    if (error._tag === "ProviderRouteNotFoundError") {
      expect(error.assetId).toBe("AAPL");
      expect(error.datasetId).toBe("fx_rate");
    }
  });
});
