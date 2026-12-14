import {
  AssetRepository,
  AssetRepositoryError,
  EodhdSymbol,
  makeInMemoryAssetRepositoryLayer,
  makeInMemoryProviderSymbolRepositoryLayer,
  makeInMemoryRouter,
  ObjectNotFoundError,
  ObjectStore,
  type ObjectStoreImpl,
  StorageError,
} from "@quarry/data";
import { type Asset, AssetId, CashAsset, currencyFromCode, SecurityAsset } from "@quarry/domain";
import { Effect, Layer, Schema, Stream } from "effect";
import { HttpEffect } from "effect/http";
import { describe, expect, it } from "vite-plus/test";
import { makeHttpApp } from "#/app.ts";

const decodeAssetId = Schema.decodeUnknownSync(AssetId);
const decodeEodhdSymbol = Schema.decodeUnknownSync(EodhdSymbol);

const aapl = SecurityAsset.make({
  id: decodeAssetId("AAPL"),
  name: "Apple Inc.",
  quoteCurrency: currencyFromCode("USD"),
  kind: "equity",
  status: "active",
});

const usdCash = CashAsset.make({
  id: decodeAssetId("CASH:USD"),
  name: "US Dollar Cash",
  quoteCurrency: currencyFromCode("USD"),
  kind: "cash",
});

const makeInMemoryObjectStoreLayer = (
  initial?: Iterable<
    readonly [string, { readonly body: Uint8Array; readonly contentType?: string }]
  >,
) => {
  const objects = new Map<string, { readonly body: Uint8Array; readonly contentType?: string }>(
    initial,
  );

  const get: ObjectStoreImpl["get"] = (key) => {
    const entry = objects.get(key);
    if (entry === undefined) {
      return Effect.fail(new ObjectNotFoundError({ key }));
    }

    return Effect.succeed({
      key,
      contentType: entry.contentType,
      size: entry.body.byteLength,
      stream: Stream.make(entry.body),
      bytes: () => Effect.succeed(entry.body),
      text: () => Effect.succeed(new TextDecoder().decode(entry.body)),
    });
  };

  const put: ObjectStoreImpl["put"] = (key, body, options) =>
    Effect.sync(() => {
      const bytes = typeof body === "string" ? new TextEncoder().encode(body) : body;
      objects.set(key, { body: bytes, contentType: options?.contentType });
    });

  return {
    objects,
    layer: Layer.succeed(ObjectStore, ObjectStore.of({ get, put })),
  };
};

const makeTestHandler = async (overrides?: {
  readonly assetRepo?: Layer.Layer<AssetRepository>;
  readonly objectStore?: Layer.Layer<ObjectStore>;
  readonly defaultProviders?: Parameters<typeof makeInMemoryRouter>[0]["defaultProviders"];
}) => {
  const store = makeInMemoryObjectStoreLayer();
  const services = Layer.mergeAll(
    overrides?.assetRepo ??
      makeInMemoryAssetRepositoryLayer(
        new Map<AssetId, Asset>([
          [aapl.id, aapl],
          [usdCash.id, usdCash],
        ]),
      ),
    makeInMemoryRouter({
      defaultProviders: overrides?.defaultProviders ?? { eod_prices: "eodhd" },
    }),
    makeInMemoryProviderSymbolRepositoryLayer([
      {
        assetId: aapl.id,
        target: { providerId: "eodhd", symbol: decodeEodhdSymbol("AAPL.US") },
      },
    ]),
    overrides?.objectStore ?? store.layer,
  );

  // Build the services once so in-memory state persists across requests made
  // through the same handler (providing the layer per request would rebuild it).
  const context = await Effect.runPromise(Effect.scoped(Layer.build(services)));
  const app = await Effect.runPromise(makeHttpApp);
  return {
    store,
    handler: HttpEffect.toWebHandler(app.pipe(Effect.provide(context))),
  };
};

describe("HTTP routes", () => {
  it("GET /assets/:assetId returns the asset as JSON", async () => {
    const { handler } = await makeTestHandler();
    const res = await handler(new Request("http://localhost/assets/AAPL"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...aapl, quoteCurrency: "USD" });
  });

  it("GET /assets/:assetId decodes percent-encoded asset IDs", async () => {
    const { handler } = await makeTestHandler();
    const res = await handler(new Request("http://localhost/assets/CASH%3AUSD"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ...usdCash, quoteCurrency: "USD" });
  });

  it("GET /assets/:assetId returns 404 when the asset is missing", async () => {
    const { handler } = await makeTestHandler();
    const res = await handler(new Request("http://localhost/assets/UNKNOWN"));

    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Asset not found: UNKNOWN");
  });

  it("GET /assets/:assetId/route/:datasetId resolves asset, provider, and symbol", async () => {
    const { handler } = await makeTestHandler();
    const res = await handler(new Request("http://localhost/assets/AAPL/route/eod_prices"));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      asset: aapl,
      datasetId: "eod_prices",
      providerId: "eodhd",
      target: { providerId: "eodhd", symbol: "AAPL.US" },
    });
  });

  it("GET /assets/:assetId/route/:datasetId returns 400 for an invalid dataset ID", async () => {
    const { handler } = await makeTestHandler();
    const res = await handler(new Request("http://localhost/assets/AAPL/route/not_a_dataset"));

    expect(res.status).toBe(400);
  });

  it("GET /assets/:assetId/route/:datasetId returns 404 when no provider route exists", async () => {
    const { handler } = await makeTestHandler({ defaultProviders: {} });
    const res = await handler(new Request("http://localhost/assets/AAPL/route/eod_prices"));

    expect(res.status).toBe(404);
    expect(await res.text()).toBe("No provider route for AAPL/eod_prices");
  });

  it("GET /assets/:assetId/route/:datasetId returns 404 when no provider symbol exists", async () => {
    const { handler } = await makeTestHandler();
    const res = await handler(new Request("http://localhost/assets/CASH%3AUSD/route/eod_prices"));

    expect(res.status).toBe(404);
    expect(await res.text()).toBe("No eodhd symbol for CASH:USD");
  });

  it("PUT /objects/* and GET /objects/* store and stream raw objects with content type and length", async () => {
    const { handler, store } = await makeTestHandler();
    const payload = JSON.stringify({ close: 210.5 });

    const putRes = await handler(
      new Request("http://localhost/objects/raw/eodhd/AAPL%20US.json", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: payload,
      }),
    );

    expect(putRes.status).toBe(201);
    expect(store.objects.has("raw/eodhd/AAPL US.json")).toBe(true);

    const getRes = await handler(new Request("http://localhost/objects/raw/eodhd/AAPL%20US.json"));
    expect(getRes.status).toBe(200);
    expect(getRes.headers.get("content-type")).toBe("application/json");
    expect(getRes.headers.get("content-length")).toBe(String(Buffer.byteLength(payload)));
    expect(await getRes.text()).toBe(payload);
  });

  it("GET /objects/* returns 404 for missing objects and bare root path", async () => {
    const { handler } = await makeTestHandler();

    const missing = await handler(new Request("http://localhost/objects/raw/eodhd/missing.json"));
    expect(missing.status).toBe(404);
    expect(await missing.text()).toBe("Not found");

    const root = await handler(new Request("http://localhost/objects"));
    expect(root.status).toBe(404);
    expect(await root.text()).toBe("Not found");
  });

  it("PUT /objects returns 400 when object key is empty", async () => {
    const { handler } = await makeTestHandler();
    const res = await handler(
      new Request("http://localhost/objects", { method: "PUT", body: "data" }),
    );

    expect(res.status).toBe(400);
  });

  it("returns 404 for unsupported HTTP methods", async () => {
    const { handler } = await makeTestHandler();
    const res = await handler(new Request("http://localhost/assets/AAPL", { method: "POST" }));

    expect(res.status).toBe(404);
  });

  it("PUT outside /objects returns 404 and does not write to the object store", async () => {
    const { handler, store } = await makeTestHandler();
    const res = await handler(
      new Request("http://localhost/assets/AAPL", { method: "PUT", body: "data" }),
    );

    expect(res.status).toBe(404);
    expect(store.objects.size).toBe(0);
  });

  it("returns 500 on repository and storage failures", async () => {
    const failingAssetRepo = Layer.succeed(
      AssetRepository,
      AssetRepository.of({
        getById: () =>
          Effect.fail(new AssetRepositoryError({ operation: "getById", cause: "d1 down" })),
        getByIds: () =>
          Effect.fail(new AssetRepositoryError({ operation: "getByIds", cause: "d1 down" })),
        create: () =>
          Effect.fail(new AssetRepositoryError({ operation: "create", cause: "d1 down" })),
        delete: () =>
          Effect.fail(new AssetRepositoryError({ operation: "delete", cause: "d1 down" })),
      }),
    );
    const failingStore = Layer.succeed(
      ObjectStore,
      ObjectStore.of({
        get: (key) => Effect.fail(new StorageError({ key, operation: "get", cause: "r2 down" })),
        put: (key) => Effect.fail(new StorageError({ key, operation: "put", cause: "r2 down" })),
      }),
    );

    const { handler } = await makeTestHandler({
      assetRepo: failingAssetRepo,
      objectStore: failingStore,
    });

    const assetRes = await handler(new Request("http://localhost/assets/AAPL"));
    expect(assetRes.status).toBe(500);
    expect(await assetRes.text()).toBe("d1 down");

    const storeRes = await handler(new Request("http://localhost/objects/raw/eodhd/aapl.json"));
    expect(storeRes.status).toBe(500);
  });
});

describe("POST /assets", () => {
  const msft = {
    id: "MSFT",
    name: "Microsoft Corp.",
    kind: "equity",
    status: "active",
    quoteCurrency: "USD",
  };

  const postAsset = (body: unknown) =>
    new Request("http://localhost/assets", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("creates the asset and its symbols, returning 201 with the asset", async () => {
    const { handler } = await makeTestHandler();
    const res = await handler(
      postAsset({ asset: msft, symbols: [{ providerId: "eodhd", symbol: "MSFT.US" }] }),
    );

    expect(res.status).toBe(201);
    expect(await res.json()).toEqual(msft);

    const route = await handler(new Request("http://localhost/assets/MSFT/route/eod_prices"));
    expect(route.status).toBe(200);
    expect((await route.json()).target).toEqual({ providerId: "eodhd", symbol: "MSFT.US" });
  });

  it("returns 409 when the asset already exists", async () => {
    const { handler } = await makeTestHandler();
    const res = await handler(postAsset({ asset: { ...msft, id: "AAPL" }, symbols: [] }));

    expect(res.status).toBe(409);
    expect(await res.text()).toBe("Asset already exists: AAPL");
  });

  it("returns 400 for an invalid body", async () => {
    const { handler } = await makeTestHandler();
    const res = await handler(postAsset({ asset: { ...msft, quoteCurrency: "XYZ" }, symbols: [] }));

    expect(res.status).toBe(400);
  });

  it("returns 400 for unknown fields instead of silently dropping them", async () => {
    const { handler } = await makeTestHandler();

    const typo = await handler(postAsset({ asset: { ...msft, quoteCurency: "USD" }, symbols: [] }));
    expect(typo.status).toBe(400);

    const eurCash = { id: "CASH:EUR", name: "Euro Cash", kind: "cash", quoteCurrency: "EUR" };
    const cashWithStatus = await handler(
      postAsset({ asset: { ...eurCash, status: "active" }, symbols: [] }),
    );
    expect(cashWithStatus.status).toBe(400);
    // Same cash asset without the stray `status` is valid.
    const cash = await handler(postAsset({ asset: eurCash, symbols: [] }));
    expect(cash.status).toBe(201);

    const extraTopLevel = await handler(postAsset({ asset: msft, symbols: [], dryRun: true }));
    expect(extraTopLevel.status).toBe(400);
  });

  it("returns 409 and rolls back the asset when a symbol conflicts", async () => {
    const { handler } = await makeTestHandler();
    // AAPL.US is already mapped to AAPL.
    const res = await handler(
      postAsset({ asset: msft, symbols: [{ providerId: "eodhd", symbol: "AAPL.US" }] }),
    );

    expect(res.status).toBe(409);
    expect(await res.text()).toBe("Conflicting eodhd symbol AAPL.US for MSFT");

    const get = await handler(new Request("http://localhost/assets/MSFT"));
    expect(get.status).toBe(404);
  });

  it("still returns the original error when the rollback itself fails", async () => {
    const deleted: Array<AssetId> = [];
    const assetRepoWithFailingDelete = Layer.succeed(
      AssetRepository,
      AssetRepository.of({
        getById: () =>
          Effect.fail(new AssetRepositoryError({ operation: "getById", cause: "unused" })),
        getByIds: () =>
          Effect.fail(new AssetRepositoryError({ operation: "getByIds", cause: "unused" })),
        create: (asset) => Effect.succeed(asset),
        delete: (assetId) =>
          Effect.sync(() => deleted.push(assetId)).pipe(
            Effect.andThen(
              Effect.fail(new AssetRepositoryError({ operation: "delete", cause: "d1 down" })),
            ),
          ),
      }),
    );

    const { handler } = await makeTestHandler({ assetRepo: assetRepoWithFailingDelete });
    const res = await handler(
      postAsset({ asset: msft, symbols: [{ providerId: "eodhd", symbol: "AAPL.US" }] }),
    );

    expect(res.status).toBe(409);
    expect(deleted).toEqual(["MSFT"]);
  });
});
