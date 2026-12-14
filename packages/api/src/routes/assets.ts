import {
  AssetRepository,
  DatasetRouter,
  ProviderSymbolRepository,
  ProviderTarget,
} from "@quarry/data";
import {
  AssetId,
  CashAsset,
  CurrencyFromCode,
  MarketDatasetId,
  SecurityAsset,
} from "@quarry/domain";
import { Effect, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

const AssetParams = Schema.Struct({
  assetId: AssetId,
});

const AssetRouteParams = Schema.Struct({
  assetId: AssetId,
  datasetId: MarketDatasetId,
});

const CashAssetJson = CashAsset.pipe(Schema.fieldsAssign({ quoteCurrency: CurrencyFromCode }));

const SecurityAssetJson = SecurityAsset.pipe(
  Schema.fieldsAssign({ quoteCurrency: CurrencyFromCode }),
);

const AssetJson = Schema.Union([CashAssetJson, SecurityAssetJson]);

const GetAssetSuccess = AssetJson;

const getAsset = HttpRouter.route(
  "GET",
  "/:assetId",
  Effect.gen(function* () {
    const { assetId } = yield* HttpRouter.schemaPathParams(AssetParams);
    const assets = yield* AssetRepository;
    const asset = yield* assets.getById(assetId);
    return yield* HttpServerResponse.schemaJson(GetAssetSuccess)(asset);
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

const CreateAssetPayload = Schema.Struct({
  asset: AssetJson,
  symbols: Schema.Array(ProviderTarget),
});
const CreateAssetSuccess = AssetJson;

const createAsset = HttpRouter.route(
  "POST",
  "/",
  Effect.gen(function* () {
    const { asset, symbols } = yield* HttpServerRequest.schemaBodyJson(CreateAssetPayload, {
      onExcessProperty: "error",
    });
    const assets = yield* AssetRepository;
    const providerSymbols = yield* ProviderSymbolRepository;

    const inserted = yield* assets.create(asset);

    // D1 has no transactions: if any symbol insert fails, compensate by
    // deleting the asset (symbols already inserted go with it via ON DELETE
    // CASCADE). `onError` re-raises the original error and requires the
    // cleanup to be infallible, so a failed rollback is logged, not surfaced.
    yield* Effect.forEach(symbols, (target) => providerSymbols.create(inserted.id, target)).pipe(
      Effect.onError(() =>
        assets
          .delete(inserted.id)
          .pipe(
            Effect.catch((error) =>
              Effect.logError(
                `Rollback failed: asset ${inserted.id} was created but its symbols were not`,
                error,
              ),
            ),
          ),
      ),
    );

    return yield* HttpServerResponse.schemaJson(CreateAssetSuccess)(inserted, { status: 201 });
  }),
);

export const AssetRoutes = HttpRouter.addAll([createAsset, getAsset, getAssetProviderRoute], {
  prefix: "/assets",
});
