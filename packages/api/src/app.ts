import { Effect, Layer } from "effect";
import { AssetRoutes } from "#/routes/assets.ts";
import { ObjectRoutes } from "#/routes/objects.ts";
import { HttpRouter, HttpServerResponse } from "effect/http";

export const AppRoutes = Layer.mergeAll(AssetRoutes, ObjectRoutes);

/**
 * Compiles `AppRoutes` into a reusable `HttpEffect` with domain error-to-HTTP
 * response mapping. Unmatched routes surface as `HttpServerError` (`RouteNotFound`)
 * so the runtime's HTTP boundary responds with 404.
 */
export const makeHttpApp = Effect.gen(function* () {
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
      AssetAlreadyExistsError: (error) =>
        Effect.succeed(
          HttpServerResponse.text(`Asset already exists: ${error.assetId}`, { status: 409 }),
        ),
      ProviderSymbolConflictError: (error) =>
        Effect.succeed(
          HttpServerResponse.text(
            `Conflicting ${error.target.providerId} symbol ${error.target.symbol} for ${error.assetId}`,
            { status: 409 },
          ),
        ),
    }),
  );
}).pipe(Effect.scoped);
