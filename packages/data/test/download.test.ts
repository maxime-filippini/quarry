import {
  type Asset,
  AssetId,
  CashAsset,
  currencyFromCode,
  IsoDate,
  type MarketDatasetRequest,
  SecurityAsset,
} from "@quarry/domain";
import { Effect, Layer, Schema, Stream } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { makeInMemoryAssetRepositoryLayer } from "#/assets.ts";
import { downloadDataset } from "#/download.ts";
import { EodhdClient } from "#/providers/eodhd/client.ts";
import { EodhdAuthError, EodhdTickerNotFoundError } from "#/providers/eodhd/errors.ts";
import { type EodhdEodPriceBar, EodhdSymbol } from "#/providers/eodhd/schemas.ts";
import { Fetcher } from "#/providers/fetcher.ts";
import { type InMemoryRouterConfig, makeInMemoryRouter } from "#/routing.ts";
import { ObjectNotFoundError, ObjectStore, StorageError } from "#/storage.ts";
import { makeInMemoryProviderSymbolRepositoryLayer, type SymbolMappingEntry } from "#/symbols.ts";
import { DatasetWriter } from "#/writer.ts";

const decodeAssetId = Schema.decodeUnknownSync(AssetId);
const decodeDate = Schema.decodeUnknownSync(IsoDate);
const decodeEodhdSymbol = Schema.decodeUnknownSync(EodhdSymbol);

const FROM = decodeDate("2026-01-02");
const TO = decodeDate("2026-01-05");

const eodPricesRequest: MarketDatasetRequest = {
  datasetId: "eod_prices",
  params: { from: FROM, to: TO },
};

const fxRateRequest: MarketDatasetRequest = {
  datasetId: "fx_rate",
  params: { from: FROM, to: TO },
};

const aapl = SecurityAsset.make({
  id: decodeAssetId("AAPL"),
  name: "Apple Inc.",
  quoteCurrency: currencyFromCode("USD"),
  kind: "equity",
  status: "active",
});

const usdCash = CashAsset.make({
  id: decodeAssetId("CASH:USD"),
  name: "USD Cash",
  quoteCurrency: currencyFromCode("USD"),
  kind: "cash",
});

const sampleBar = (date: string, close: number): EodhdEodPriceBar => ({
  date: decodeDate(date),
  open: close,
  high: close,
  low: close,
  close,
  adjusted_close: close,
  volume: 1_000,
});

type StoredObject = {
  readonly body: string | Uint8Array;
  readonly contentType?: string;
};

const makeTestHarness = (options?: {
  readonly assets?: ReadonlyArray<Asset>;
  readonly router?: InMemoryRouterConfig;
  readonly symbols?: ReadonlyArray<SymbolMappingEntry>;
  readonly getEod?: EodhdClient["Service"]["getEod"];
  readonly put?: ObjectStore["Service"]["put"];
}) => {
  const stored = new Map<string, StoredObject>();
  const requestedSymbols: Array<EodhdSymbol> = [];

  const assets = options?.assets ?? [aapl, usdCash];
  const assetMap = new Map<AssetId, Asset>(assets.map((asset) => [asset.id, asset]));

  const routerConfig: InMemoryRouterConfig = options?.router ?? {
    defaultProviders: { eod_prices: "eodhd" },
  };

  const symbols: ReadonlyArray<SymbolMappingEntry> = options?.symbols ?? [
    {
      assetId: aapl.id,
      target: { providerId: "eodhd", symbol: decodeEodhdSymbol("AAPL.US") },
    },
  ];

  const defaultGetEod: EodhdClient["Service"]["getEod"] = ({ symbol }) => {
    requestedSymbols.push(symbol);
    return Effect.succeed([sampleBar("2026-01-02", 241.8), sampleBar("2026-01-05", 244.3)]);
  };

  const defaultGet: ObjectStore["Service"]["get"] = (key) => {
    const entry = stored.get(key);
    if (entry === undefined) {
      return Effect.fail(new ObjectNotFoundError({ key }));
    }
    const bytes =
      typeof entry.body === "string" ? new TextEncoder().encode(entry.body) : entry.body;
    const text = typeof entry.body === "string" ? entry.body : new TextDecoder().decode(entry.body);
    return Effect.succeed({
      key,
      ...(entry.contentType !== undefined ? { contentType: entry.contentType } : {}),
      size: bytes.byteLength,
      stream: Stream.make(bytes),
      bytes: () => Effect.succeed(bytes),
      text: () => Effect.succeed(text),
    });
  };

  const defaultPut: ObjectStore["Service"]["put"] = (key, body, putOptions) =>
    Effect.sync(() => {
      stored.set(key, {
        body,
        ...(putOptions?.contentType !== undefined ? { contentType: putOptions.contentType } : {}),
      });
    });

  const eodhdClientLayer = Layer.succeed(
    EodhdClient,
    EodhdClient.of({
      getEod: (params) => {
        if (options?.getEod !== undefined) {
          requestedSymbols.push(params.symbol);
          return options.getEod(params);
        }
        return defaultGetEod(params);
      },
    }),
  );

  const objectStoreLayer = Layer.succeed(
    ObjectStore,
    ObjectStore.of({ get: defaultGet, put: options?.put ?? defaultPut }),
  );

  const layer = Layer.mergeAll(
    makeInMemoryAssetRepositoryLayer(assetMap),
    makeInMemoryRouter(routerConfig),
    makeInMemoryProviderSymbolRepositoryLayer(symbols),
    Fetcher.layer.pipe(Layer.provide(eodhdClientLayer)),
    DatasetWriter.layer.pipe(Layer.provide(objectStoreLayer)),
  );

  return { stored, requestedSymbols, layer };
};

describe("downloadDataset", () => {
  it("resolves asset, validates, routes, maps symbol, fetches, and writes raw JSON", async () => {
    const bars = [sampleBar("2026-01-02", 241.8), sampleBar("2026-01-05", 244.3)];
    const { stored, requestedSymbols, layer } = makeTestHarness({
      getEod: () => Effect.succeed(bars),
    });

    const result = await Effect.runPromise(
      downloadDataset({ assetId: aapl.id, request: eodPricesRequest }).pipe(Effect.provide(layer)),
    );

    expect(requestedSymbols).toEqual(["AAPL.US"]);
    expect(result).toEqual({
      key: "raw/eodhd/daily-eod-prices/AAPL.json",
      rowCount: 2,
    });

    const written = stored.get("raw/eodhd/daily-eod-prices/AAPL.json");
    expect(written?.contentType).toBe("application/json");
    expect(JSON.parse(String(written?.body))).toEqual(bars);
  });

  it("fails with AssetNotFoundError when the asset ID does not exist", async () => {
    const { stored, requestedSymbols, layer } = makeTestHarness();
    const missingId = decodeAssetId("UNKNOWN");

    const error = await Effect.runPromise(
      Effect.flip(downloadDataset({ assetId: missingId, request: eodPricesRequest })).pipe(
        Effect.provide(layer),
      ),
    );

    expect(error._tag).toBe("AssetNotFoundError");
    if (error._tag === "AssetNotFoundError") {
      expect(error.assetId).toBe("UNKNOWN");
    }
    expect(requestedSymbols).toEqual([]);
    expect(stored.size).toBe(0);
  });

  it("fails with InvalidDatasetForAssetError for incompatible asset kinds without fetching", async () => {
    const { stored, requestedSymbols, layer } = makeTestHarness();

    const cashError = await Effect.runPromise(
      Effect.flip(downloadDataset({ assetId: usdCash.id, request: eodPricesRequest })).pipe(
        Effect.provide(layer),
      ),
    );

    expect(cashError._tag).toBe("InvalidDatasetForAssetError");
    if (cashError._tag === "InvalidDatasetForAssetError") {
      expect(cashError.assetId).toBe("CASH:USD");
      expect(cashError.assetKind).toBe("cash");
      expect(cashError.datasetId).toBe("eod_prices");
    }

    const fxError = await Effect.runPromise(
      Effect.flip(downloadDataset({ assetId: aapl.id, request: fxRateRequest })).pipe(
        Effect.provide(layer),
      ),
    );

    expect(fxError._tag).toBe("InvalidDatasetForAssetError");
    if (fxError._tag === "InvalidDatasetForAssetError") {
      expect(fxError.assetId).toBe("AAPL");
      expect(fxError.datasetId).toBe("fx_rate");
    }

    expect(requestedSymbols).toEqual([]);
    expect(stored.size).toBe(0);
  });

  it("fails with ProviderRouteNotFoundError when no provider is configured for the dataset", async () => {
    const { stored, requestedSymbols, layer } = makeTestHarness({
      router: { defaultProviders: {} },
    });

    const error = await Effect.runPromise(
      Effect.flip(downloadDataset({ assetId: aapl.id, request: eodPricesRequest })).pipe(
        Effect.provide(layer),
      ),
    );

    expect(error._tag).toBe("ProviderRouteNotFoundError");
    if (error._tag === "ProviderRouteNotFoundError") {
      expect(error.assetId).toBe("AAPL");
      expect(error.datasetId).toBe("eod_prices");
    }
    expect(requestedSymbols).toEqual([]);
    expect(stored.size).toBe(0);
  });

  it("fails with AssetNotFoundForProviderError when the asset has no symbol mapping", async () => {
    const { stored, requestedSymbols, layer } = makeTestHarness({
      symbols: [],
    });

    const error = await Effect.runPromise(
      Effect.flip(downloadDataset({ assetId: aapl.id, request: eodPricesRequest })).pipe(
        Effect.provide(layer),
      ),
    );

    expect(error._tag).toBe("AssetNotFoundForProviderError");
    if (error._tag === "AssetNotFoundForProviderError") {
      expect(error.assetId).toBe("AAPL");
      expect(error.providerId).toBe("eodhd");
    }
    expect(requestedSymbols).toEqual([]);
    expect(stored.size).toBe(0);
  });

  it("maps provider client errors to FetchError and skips writing", async () => {
    const notFoundHarness = makeTestHarness({
      getEod: ({ symbol }) => Effect.fail(new EodhdTickerNotFoundError({ symbol })),
    });

    const notFoundError = await Effect.runPromise(
      Effect.flip(downloadDataset({ assetId: aapl.id, request: eodPricesRequest })).pipe(
        Effect.provide(notFoundHarness.layer),
      ),
    );

    expect(notFoundError._tag).toBe("FetchNotFoundError");
    if (notFoundError._tag === "FetchNotFoundError") {
      expect(notFoundError.provider).toBe("eodhd");
      expect(notFoundError.symbol).toBe("AAPL.US");
    }
    expect(notFoundHarness.stored.size).toBe(0);

    const authHarness = makeTestHarness({
      getEod: () => Effect.fail(new EodhdAuthError({ cause: "401" })),
    });

    const authError = await Effect.runPromise(
      Effect.flip(downloadDataset({ assetId: aapl.id, request: eodPricesRequest })).pipe(
        Effect.provide(authHarness.layer),
      ),
    );

    expect(authError._tag).toBe("FetchAuthError");
    if (authError._tag === "FetchAuthError") {
      expect(authError.provider).toBe("eodhd");
    }
    expect(authHarness.stored.size).toBe(0);
  });

  it("maps ObjectStore failures to WriteError", async () => {
    const { layer } = makeTestHarness({
      put: (key) => Effect.fail(new StorageError({ key, operation: "put", cause: "R2 down" })),
    });

    const error = await Effect.runPromise(
      Effect.flip(downloadDataset({ assetId: aapl.id, request: eodPricesRequest })).pipe(
        Effect.provide(layer),
      ),
    );

    expect(error._tag).toBe("WriteError");
    if (error._tag === "WriteError") {
      expect(error.cause).toBeInstanceOf(StorageError);
    }
  });
});
