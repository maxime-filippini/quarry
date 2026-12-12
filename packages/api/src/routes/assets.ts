import { AssetRepository, DatasetRouter, ProviderSymbolRepository } from "@quarry/data";
import { AssetId, MarketDatasetId } from "@quarry/domain";
import { Effect, Schema } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

const AssetParams = Schema.Struct({
  assetId: AssetId,
});

const AssetRouteParams = Schema.Struct({
  assetId: AssetId,
  datasetId: MarketDatasetId,
});

const getAsset = HttpRouter.route(
  "GET",
  "/:assetId",
  Effect.gen(function* () {
    const { assetId } = yield* HttpRouter.schemaPathParams(AssetParams);
    const assets = yield* AssetRepository;
    const asset = yield* assets.getById(assetId);
    return yield* HttpServerResponse.json(asset);
  }),
);

const getAssetProviderRoute = HttpRouter.route(
  "GET",
  "/:assetId/route/:datasetId",
  Effect.gen(function* () {
    const { assetId, datasetId } = yield* HttpRouter.schemaPathParams(AssetRouteParams);
    const assets = yield* AssetRepository;
    const router = yield* DatasetRouter;
    const symbols = yield* ProviderSymbolRepository;

    const asset = yield* assets.getById(assetId);
    const providerId = yield* router.resolve(asset, datasetId);
    const target = yield* symbols.getSymbol(asset.id, providerId);

    return yield* HttpServerResponse.json({
      asset,
      datasetId,
      providerId,
      target,
    });
  }),
);

export const AssetRoutes = HttpRouter.addAll([getAsset, getAssetProviderRoute], {
  prefix: "/assets",
});
