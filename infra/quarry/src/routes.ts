import {
  AssetRepository,
  DatasetRouter,
  ObjectNotFoundError,
  ObjectStore,
  ProviderSymbolRepository,
} from "@quarry/data";
import { AssetId, MarketDatasetId } from "@quarry/domain";
import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerResponse } from "effect/http";

const AssetParams = Schema.Struct({
  assetId: AssetId,
});

const AssetRouteParams = Schema.Struct({
  assetId: AssetId,
  datasetId: MarketDatasetId,
});

const ObjectKeyParams = Schema.Struct({
  "*": Schema.NonEmptyString,
});

/** Catalog endpoints backed by D1. */
export const CatalogRoutes = HttpRouter.addAll(
  [
    HttpRouter.route(
      "GET",
      "/:assetId",
      Effect.gen(function* () {
        const { assetId } = yield* HttpRouter.schemaPathParams(AssetParams);
        const assets = yield* AssetRepository;
        const asset = yield* assets.getById(assetId);
        return yield* HttpServerResponse.json(asset);
      }),
    ),
    HttpRouter.route(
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
    ),
  ],
  { prefix: "/assets" },
);

/** Raw object store endpoints backed by R2. */
export const ObjectStoreRoutes = HttpRouter.addAll([
  HttpRouter.route("PUT", "/*", (request) =>
    Effect.gen(function* () {
      const { "*": key } = yield* HttpRouter.schemaPathParams(ObjectKeyParams);
      const store = yield* ObjectStore;
      const body = new Uint8Array(yield* request.arrayBuffer);
      yield* store.put(key, body, {
        contentType: request.headers["content-type"],
      });
      return HttpServerResponse.empty({ status: 201 });
    }),
  ),
  HttpRouter.route(
    "GET",
    "/*",
    Effect.gen(function* () {
      const { "*": key } = yield* HttpRouter.params;
      if (!key) {
        return yield* new ObjectNotFoundError({ key: "" });
      }
      const store = yield* ObjectStore;
      const object = yield* store.get(key);
      return HttpServerResponse.stream(object.stream, {
        contentType: object.contentType,
        contentLength: object.size,
      });
    }),
  ),
]);

export const AppRoutes = Layer.mergeAll(CatalogRoutes, ObjectStoreRoutes);

/**
 * Compiles `AppRoutes` into a reusable `HttpEffect` with domain error-to-HTTP
 * response mapping. Unmatched routes surface as `HttpServerError` (`RouteNotFound`)
 * so the runtime's HTTP boundary responds with 404.
 */
export const makeWorkerHttpApp = Effect.gen(function* () {
  // `HttpRouter.toHttpEffect` returns a nested effect: the outer effect builds
  // the router once, and yields the inner per-request handler (`app`) where
  // route errors live.
  const app = yield* HttpRouter.toHttpEffect(AppRoutes);

  return app.pipe(
    Effect.catchTags({
      SchemaError: (error) =>
        Effect.succeed(HttpServerResponse.text(error.message, { status: 400 })),
      AssetNotFoundError: (error) =>
        Effect.succeed(
          HttpServerResponse.text(`Asset not found: ${error.assetId}`, { status: 404 }),
        ),
      ProviderRouteNotFoundError: (error) =>
        Effect.succeed(
          HttpServerResponse.text(`No provider route for ${error.assetId}/${error.datasetId}`, {
            status: 404,
          }),
        ),
      AssetNotFoundForProviderError: (error) =>
        Effect.succeed(
          HttpServerResponse.text(`No ${error.providerId} symbol for ${error.assetId}`, {
            status: 404,
          }),
        ),
      ObjectNotFoundError: () =>
        Effect.succeed(HttpServerResponse.text("Not found", { status: 404 })),
      AssetRepositoryError: (error) =>
        Effect.succeed(HttpServerResponse.text(String(error.cause), { status: 500 })),
      ProviderSymbolRepositoryError: (error) =>
        Effect.succeed(HttpServerResponse.text(String(error.cause), { status: 500 })),
      RouterError: (error) =>
        Effect.succeed(HttpServerResponse.text(String(error.cause), { status: 500 })),
      StorageError: (error) =>
        Effect.succeed(HttpServerResponse.text(error.message, { status: 500 })),
    }),
  );
}).pipe(Effect.scoped);
