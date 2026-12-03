import {
  AssetId,
  CashAsset,
  currencyFromCode,
  FxPairFromString,
  IsoDate,
  type MarketDatasetRequest,
  SecurityAsset,
} from "@quarry/domain";
import { Effect, Layer, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { AssetRepository, sqlAssetRepositoryLayer } from "#/assets.ts";
import { downloadDataset, downloadFxRate } from "#/download.ts";
import { EodhdClient } from "#/providers/eodhd/client.ts";
import { type EodhdEodPriceBar, EodhdSymbol } from "#/providers/eodhd/schemas.ts";
import { Fetcher } from "#/providers/fetcher.ts";
import {
  DatasetRouter,
  FX_RATE_PROVIDER_ID,
  resolveFxProvider,
  sqlDatasetRouterLayer,
} from "#/routing.ts";
import { ObjectNotFoundError, ObjectStore } from "#/storage.ts";
import {
  ProviderSymbolRepository,
  resolveFxProviderTarget,
  sqlProviderSymbolRepositoryLayer,
} from "#/symbols.ts";
import { DatasetWriter } from "#/writer.ts";
import { makeTestSqliteClientLayer, makeTestSqliteDatabase, SEED_SQL } from "./helpers/sqlite.ts";

const decodeAssetId = Schema.decodeUnknownSync(AssetId);
const decodeDate = Schema.decodeUnknownSync(IsoDate);
const decodeFxPair = Schema.decodeUnknownSync(FxPairFromString);

const makeSqlCatalogLayer = (options?: { readonly seed?: boolean }) => {
  const db = makeTestSqliteDatabase(options);
  const sqlLayer = makeTestSqliteClientLayer(db);
  const catalogLayer = Layer.mergeAll(
    sqlAssetRepositoryLayer,
    sqlProviderSymbolRepositoryLayer,
    sqlDatasetRouterLayer,
  ).pipe(Layer.provide(sqlLayer));

  return { db, catalogLayer };
};

describe("D1 SQL schema and seed", () => {
  it("applies the initial migration and seed idempotently", () => {
    const db = makeTestSqliteDatabase({ seed: true });
    try {
      // Re-running the seed SQL should be a safe no-op
      db.exec(SEED_SQL);

      const counts = {
        providers: (db.prepare("SELECT COUNT(*) AS n FROM providers").get() as { n: number }).n,
        assets: (db.prepare("SELECT COUNT(*) AS n FROM assets").get() as { n: number }).n,
        symbols: (db.prepare("SELECT COUNT(*) AS n FROM provider_symbols").get() as { n: number })
          .n,
        defaults: (
          db.prepare("SELECT COUNT(*) AS n FROM dataset_default_routes").get() as { n: number }
        ).n,
      };

      expect(counts).toEqual({
        providers: 1,
        assets: 18,
        symbols: 16,
        defaults: 2,
      });
    } finally {
      db.close();
    }
  });

  it("enforces cash vs security status invariants and foreign keys", () => {
    const db = makeTestSqliteDatabase({ seed: true });
    try {
      expect(() =>
        db
          .prepare(
            "INSERT INTO assets (id, name, kind, quote_currency, status) VALUES ('BAD_CASH', 'Bad', 'cash', 'USD', 'active')",
          )
          .run(),
      ).toThrow();

      expect(() =>
        db
          .prepare(
            "INSERT INTO assets (id, name, kind, quote_currency, status) VALUES ('BAD_EQ', 'Bad', 'equity', 'USD', NULL)",
          )
          .run(),
      ).toThrow();

      expect(() =>
        db
          .prepare(
            "INSERT INTO provider_symbols (asset_id, provider_id, symbol) VALUES ('MISSING', 'eodhd', 'MISSING.US')",
          )
          .run(),
      ).toThrow();
    } finally {
      db.close();
    }
  });
});

describe("sqlAssetRepositoryLayer", () => {
  it("decodes seeded security and cash rows into domain Asset types", async () => {
    const { catalogLayer } = makeSqlCatalogLayer();

    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const repo = yield* AssetRepository;
          const aapl = yield* repo.getById(decodeAssetId("AAPL"));
          const vwce = yield* repo.getById(decodeAssetId("VWCE"));
          const eurCash = yield* repo.getById(decodeAssetId("CASH:EUR"));
          return { aapl, vwce, eurCash };
        }).pipe(Effect.provide(catalogLayer)),
      ),
    );

    expect(result.aapl).toEqual(
      SecurityAsset.make({
        id: decodeAssetId("AAPL"),
        name: "Apple Inc.",
        quoteCurrency: currencyFromCode("USD"),
        kind: "equity",
        status: "active",
      }),
    );
    expect(result.vwce).toEqual(
      SecurityAsset.make({
        id: decodeAssetId("VWCE"),
        name: "Vanguard FTSE All-World UCITS ETF",
        quoteCurrency: currencyFromCode("EUR"),
        kind: "etf",
        status: "active",
      }),
    );
    expect(result.eurCash).toEqual(
      CashAsset.make({
        id: decodeAssetId("CASH:EUR"),
        name: "Euro Cash",
        quoteCurrency: currencyFromCode("EUR"),
        kind: "cash",
      }),
    );
  });

  it("fails with AssetNotFoundError when an asset is missing", async () => {
    const { catalogLayer } = makeSqlCatalogLayer();
    const missingId = decodeAssetId("UNKNOWN");

    const error = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const repo = yield* AssetRepository;
          return yield* Effect.flip(repo.getById(missingId));
        }).pipe(Effect.provide(catalogLayer)),
      ),
    );

    expect(error._tag).toBe("AssetNotFoundError");
    if (error._tag === "AssetNotFoundError") {
      expect(error.id).toBe("UNKNOWN");
    }
  });

  it("returns deduped found/missing results via getByIds including chunked lookups", async () => {
    const { db, catalogLayer } = makeSqlCatalogLayer();

    // Insert 60 extra assets so getByIds spans multiple 50-item SQL IN chunks
    const insert = db.prepare(
      "INSERT INTO assets (id, name, kind, quote_currency, status) VALUES (?, ?, 'equity', 'USD', 'active')",
    );
    const bulkIds: Array<AssetId> = [];
    for (let i = 0; i < 60; i++) {
      const id = `BULK_${i}`;
      insert.run(id, `Bulk Asset ${i}`);
      bulkIds.push(decodeAssetId(id));
    }

    const missingId = decodeAssetId("MISSING");
    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const repo = yield* AssetRepository;
          const empty = yield* repo.getByIds([]);
          const batch = yield* repo.getByIds([
            decodeAssetId("AAPL"),
            missingId,
            ...bulkIds,
            missingId,
            decodeAssetId("AAPL"),
          ]);
          return { empty, batch };
        }).pipe(Effect.provide(catalogLayer)),
      ),
    );

    expect(result.empty.found.size).toBe(0);
    expect(result.empty.missing).toEqual([]);
    expect(result.batch.found.size).toBe(61);
    expect(result.batch.missing).toEqual([missingId]);
  });

  it("fails with AssetRepositoryError if a stored row violates domain schema", async () => {
    const { db, catalogLayer } = makeSqlCatalogLayer();
    db.prepare(
      "INSERT INTO assets (id, name, kind, quote_currency, status) VALUES ('BAD_CCY', 'Bad Currency', 'equity', 'ZZZ', 'active')",
    ).run();

    const error = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const repo = yield* AssetRepository;
          return yield* Effect.flip(repo.getById(decodeAssetId("BAD_CCY")));
        }).pipe(Effect.provide(catalogLayer)),
      ),
    );

    expect(error._tag).toBe("AssetRepositoryError");
    if (error._tag === "AssetRepositoryError") {
      expect(error.operation).toBe("getById");
    }
  });
});

describe("sqlProviderSymbolRepositoryLayer", () => {
  it("resolves seeded provider targets and rejects unmapped assets", async () => {
    const { catalogLayer } = makeSqlCatalogLayer();

    const result = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const repo = yield* ProviderSymbolRepository;
          const vwce = yield* repo.getSymbol(decodeAssetId("VWCE"), "eodhd");
          const missing = yield* Effect.flip(repo.getSymbol(decodeAssetId("CASH:USD"), "eodhd"));
          return { vwce, missing };
        }).pipe(Effect.provide(catalogLayer)),
      ),
    );

    expect(result.vwce).toEqual({
      provider: "eodhd",
      symbol: Schema.decodeUnknownSync(EodhdSymbol)("VWCE.XETRA"),
    });
    expect(result.missing._tag).toBe("AssetNotFoundForProviderError");
  });

  it("fails with ProviderSymbolRepositoryError when a stored symbol fails schema validation", async () => {
    const { db, catalogLayer } = makeSqlCatalogLayer();
    db.prepare(
      "INSERT INTO provider_symbols (asset_id, provider_id, symbol) VALUES ('CASH:USD', 'eodhd', 'not valid')",
    ).run();

    const error = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const repo = yield* ProviderSymbolRepository;
          return yield* Effect.flip(repo.getSymbol(decodeAssetId("CASH:USD"), "eodhd"));
        }).pipe(Effect.provide(catalogLayer)),
      ),
    );

    expect(error._tag).toBe("ProviderSymbolRepositoryError");
  });

  it("derives FX provider targets deterministically for EODHD", () => {
    const pair = decodeFxPair("EUR-USD");
    expect(resolveFxProvider(pair)).toBe(FX_RATE_PROVIDER_ID);
    expect(resolveFxProviderTarget(pair, "eodhd")).toEqual({
      provider: "eodhd",
      symbol: "EURUSD.FOREX",
    });
  });
});

describe("sqlDatasetRouterLayer", () => {
  it("resolves via default routes, per-asset overrides, and fails when unconfigured", async () => {
    const { catalogLayer } = makeSqlCatalogLayer();

    const aapl = SecurityAsset.make({
      id: decodeAssetId("AAPL"),
      name: "Apple Inc.",
      quoteCurrency: currencyFromCode("USD"),
      kind: "equity",
      status: "active",
    });
    const msft = SecurityAsset.make({
      id: decodeAssetId("MSFT"),
      name: "Microsoft Corporation",
      quoteCurrency: currencyFromCode("USD"),
      kind: "equity",
      status: "active",
    });

    const defaultProvider = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const router = yield* DatasetRouter;
          return yield* router.resolve(aapl, "eod_prices");
        }).pipe(Effect.provide(catalogLayer)),
      ),
    );
    expect(defaultProvider).toBe("eodhd");

    // Remove the default route and add a per-asset override only for AAPL
    const overrideDb = makeTestSqliteDatabase({ seed: true });
    overrideDb.prepare("DELETE FROM dataset_default_routes WHERE dataset_id = 'eod_prices'").run();
    overrideDb
      .prepare(
        "INSERT INTO dataset_route_overrides (asset_id, dataset_id, provider_id) VALUES ('AAPL', 'eod_prices', 'eodhd')",
      )
      .run();

    const overrideLayer = sqlDatasetRouterLayer.pipe(
      Layer.provide(makeTestSqliteClientLayer(overrideDb)),
    );

    const overrideResult = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const router = yield* DatasetRouter;
          const aaplRoute = yield* router.resolve(aapl, "eod_prices");
          const msftError = yield* Effect.flip(router.resolve(msft, "eod_prices"));
          return { aaplRoute, msftError };
        }).pipe(Effect.provide(overrideLayer)),
      ),
    );

    expect(overrideResult.aaplRoute).toBe("eodhd");
    expect(overrideResult.msftError._tag).toBe("ProviderRouteNotFoundError");
  });
});

describe("SQL catalog end-to-end with downloadDataset & downloadFxRate", () => {
  it("routes asset and FX downloads through the SQL-backed catalog and hardcoded FX provider", async () => {
    const { catalogLayer } = makeSqlCatalogLayer();
    const stored = new Map<string, string>();
    const requestedSymbols: Array<EodhdSymbol> = [];

    const sampleBar = (date: string, close: number): EodhdEodPriceBar => ({
      date: decodeDate(date),
      open: close,
      high: close,
      low: close,
      close,
      adjusted_close: close,
      volume: 100,
    });

    const eodhdClientLayer = Layer.succeed(
      EodhdClient,
      EodhdClient.of({
        getEod: ({ symbol }) => {
          requestedSymbols.push(symbol);
          return Effect.succeed([sampleBar("2026-01-02", 125.5)]);
        },
      }),
    );

    const objectStoreLayer = Layer.succeed(
      ObjectStore,
      ObjectStore.of({
        get: (key) => Effect.fail(new ObjectNotFoundError({ key })),
        put: (key, body) =>
          Effect.sync(() => {
            stored.set(key, typeof body === "string" ? body : new TextDecoder().decode(body));
          }),
      }),
    );

    const appLayer = Layer.mergeAll(
      catalogLayer,
      Fetcher.layer.pipe(Layer.provide(eodhdClientLayer)),
      DatasetWriter.layer.pipe(Layer.provide(objectStoreLayer)),
    );

    const params = { from: decodeDate("2026-01-02"), to: decodeDate("2026-01-05") };
    const eodRequest: MarketDatasetRequest = { datasetId: "eod_prices", params };

    const [vwceOut, fxOut] = await Effect.runPromise(
      Effect.scoped(
        Effect.all([
          downloadDataset({ assetId: decodeAssetId("VWCE"), request: eodRequest }),
          downloadFxRate({ pair: decodeFxPair("EUR-USD"), params }),
        ]).pipe(Effect.provide(appLayer)),
      ),
    );

    expect(requestedSymbols).toEqual(["VWCE.XETRA", "EURUSD.FOREX"]);
    expect(vwceOut).toEqual({
      key: "raw/eodhd/daily-eod-prices/VWCE.json",
      rowCount: 1,
    });
    expect(fxOut).toEqual({
      key: "raw/eodhd/daily-fx-rates/EUR-USD.json",
      rowCount: 1,
    });
    expect(stored.has("raw/eodhd/daily-eod-prices/VWCE.json")).toBe(true);
    expect(stored.has("raw/eodhd/daily-fx-rates/EUR-USD.json")).toBe(true);
  });
});
