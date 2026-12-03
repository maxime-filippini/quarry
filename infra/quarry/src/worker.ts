import * as Cloudflare from "@alchemy.run/cloudflare";
import {
  AssetRepository,
  DatasetRouter,
  ObjectStore,
  ProviderSymbolRepository,
} from "@quarry/data";
import { AssetId, MarketDatasetId } from "@quarry/domain";
import { Effect, Layer, Schema } from "effect";
import { HttpServerRequest } from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import { makeD1CatalogLayer } from "./adapters/d1-catalog.ts";
import { makeR2ObjectStoreLayer } from "./adapters/r2-object-store.ts";
import { RawMarketDataBucket } from "./buckets.ts";
import { QuarryDatabase } from "./database.ts";

const decodeAssetId = Schema.decodeUnknownEffect(AssetId);
const decodeDatasetId = Schema.decodeUnknownEffect(MarketDatasetId);

export default Cloudflare.Worker(
  "Worker",
  {
    main: import.meta.url,
  },
  Effect.gen(function* () {
    const bucket = yield* Cloudflare.R2.ReadWriteBucket(RawMarketDataBucket);
    const database = yield* Cloudflare.D1.QueryDatabase(QuarryDatabase);

    const layer = Layer.mergeAll(makeR2ObjectStoreLayer(bucket), makeD1CatalogLayer(database));

    return {
      fetch: Effect.gen(function* () {
        const request = yield* HttpServerRequest;
        const url = new URL(request.url);
        const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);

        // Catalog endpoints backed by D1
        if (request.method === "GET" && segments[0] === "assets" && segments.length === 2) {
          const assetId = yield* decodeAssetId(segments[1]);
          const assets = yield* AssetRepository;
          const asset = yield* assets.getById(assetId);
          return HttpServerResponse.jsonUnsafe(asset);
        }

        if (
          request.method === "GET" &&
          segments[0] === "assets" &&
          segments[2] === "route" &&
          segments.length === 4
        ) {
          const assetId = yield* decodeAssetId(segments[1]);
          const datasetId = yield* decodeDatasetId(segments[3]);
          const assets = yield* AssetRepository;
          const router = yield* DatasetRouter;
          const symbols = yield* ProviderSymbolRepository;

          const asset = yield* assets.getById(assetId);
          const providerId = yield* router.resolve(asset, datasetId);
          const target = yield* symbols.getSymbol(asset.id, providerId);

          return HttpServerResponse.jsonUnsafe({
            asset,
            datasetId,
            providerId,
            target,
          });
        }

        // Raw object store endpoints backed by R2
        const store = yield* ObjectStore;
        const key = segments.join("/");

        if (request.method === "PUT") {
          const body = new Uint8Array(yield* request.arrayBuffer);
          yield* store.put(key, body, {
            contentType: request.headers["content-type"],
          });
          return HttpServerResponse.empty({ status: 201 });
        }

        const object = yield* store.get(key);
        return HttpServerResponse.stream(object.stream, {
          contentType: object.contentType,
          contentLength: object.size,
        });
      }).pipe(
        Effect.provide(layer),
        Effect.catchTags({
          SchemaError: (error) =>
            Effect.succeed(HttpServerResponse.text(error.message, { status: 400 })),
          AssetNotFoundError: (error) =>
            Effect.succeed(
              HttpServerResponse.text(`Asset not found: ${error.id}`, { status: 404 }),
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
      ),
    };
  })

    // Provide the Cloudflare bindings so R2 and D1 can be resolved
    .pipe(
      Effect.provide(
        Layer.mergeAll(Cloudflare.R2.ReadWriteBucketBinding, Cloudflare.D1.QueryDatabaseBinding),
      ),
    ),
);
