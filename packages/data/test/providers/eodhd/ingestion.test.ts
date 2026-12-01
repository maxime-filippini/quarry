import {
  AssetId,
  type CurrencyCode,
  currencyFromCode,
  FxPair,
  IsoDate,
  SecurityAsset,
} from "@quarry/domain";
import { Effect, Layer, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { EodPricesIngester, FxRateIngester } from "#/ingestion.ts";
import { EodhdClient } from "#/providers/eodhd/client.ts";
import {
  EodhdAuthError,
  EodhdDecodeError,
  EodhdQuotaExceededError,
  EodhdTickerNotFoundError,
  EodhdTransportError,
} from "#/providers/eodhd/errors.ts";
import {
  eodhdEodPricesIngesterLayer,
  eodhdFxRateIngesterLayer,
} from "#/providers/eodhd/ingestion.ts";
import type { EodhdEodPriceBar } from "#/providers/eodhd/schemas.ts";
import { ObjectStore, StorageError } from "#/storage.ts";

const FROM = Schema.decodeUnknownSync(IsoDate)("2026-01-02");
const TO = Schema.decodeUnknownSync(IsoDate)("2026-01-05");

const makeSecurity = (id: string, name = id): SecurityAsset =>
  SecurityAsset.make({
    id: Schema.decodeUnknownSync(AssetId)(id),
    name,
    quoteCurrency: currencyFromCode("USD"),
    kind: "equity",
    status: "active",
  });

const makeFxPair = (base: CurrencyCode, quote: CurrencyCode): FxPair =>
  FxPair.make({
    baseCurrency: currencyFromCode(base),
    quoteCurrency: currencyFromCode(quote),
  });

const sampleBar = (date: string, close: number): EodhdEodPriceBar => ({
  date: Schema.decodeUnknownSync(IsoDate)(date),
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

const makeTestHarness = (options: {
  readonly getEod: EodhdClient["Service"]["getEod"];
  readonly put?: ObjectStore["Service"]["put"];
}) => {
  const stored = new Map<string, StoredObject>();

  const defaultPut: ObjectStore["Service"]["put"] = (key, body, putOptions) =>
    Effect.sync(() => {
      stored.set(key, {
        body,
        ...(putOptions?.contentType !== undefined ? { contentType: putOptions.contentType } : {}),
      });
    });

  const deps = Layer.mergeAll(
    Layer.succeed(EodhdClient, EodhdClient.of({ getEod: options.getEod })),
    Layer.succeed(ObjectStore, ObjectStore.of({ put: options.put ?? defaultPut })),
  );

  const layer = Layer.mergeAll(eodhdEodPricesIngesterLayer, eodhdFxRateIngesterLayer).pipe(
    Layer.provide(deps),
  );

  return { stored, layer };
};

describe("EODHD ingester layers", () => {
  describe("eodhdEodPricesIngesterLayer (EodPricesIngester)", () => {
    it("fetches EOD bars and persists raw JSON to ObjectStore for each security", async () => {
      const aapl = makeSecurity("AAPL.US", "Apple");
      const vwce = makeSecurity("VWCE.XETRA", "Vanguard FTSE All-World");
      const fixtures: Record<string, ReadonlyArray<EodhdEodPriceBar>> = {
        "AAPL.US": [sampleBar("2026-01-02", 241.8), sampleBar("2026-01-05", 244.3)],
        "VWCE.XETRA": [sampleBar("2026-01-02", 130.5)],
      };

      const { stored, layer } = makeTestHarness({
        getEod: ({ symbol }) => Effect.succeed(fixtures[symbol] ?? []),
      });

      const summary = await Effect.runPromise(
        Effect.gen(function* () {
          const ingester = yield* EodPricesIngester;
          return yield* ingester.ingest({
            subjects: [aapl, vwce],
            from: FROM,
            to: TO,
          });
        }).pipe(Effect.provide(layer)),
      );

      expect(summary.failed).toEqual([]);
      expect(summary.succeeded).toEqual([
        {
          _tag: "Succeeded",
          subject: aapl,
          key: "raw/eodhd/daily-eod-prices/AAPL.US.json",
          rowCount: 2,
        },
        {
          _tag: "Succeeded",
          subject: vwce,
          key: "raw/eodhd/daily-eod-prices/VWCE.XETRA.json",
          rowCount: 1,
        },
      ]);

      const aaplStored = stored.get("raw/eodhd/daily-eod-prices/AAPL.US.json");
      expect(aaplStored?.contentType).toBe("application/json");
      expect(JSON.parse(String(aaplStored?.body))).toEqual(fixtures["AAPL.US"]);

      const vwceStored = stored.get("raw/eodhd/daily-eod-prices/VWCE.XETRA.json");
      expect(vwceStored?.contentType).toBe("application/json");
      expect(JSON.parse(String(vwceStored?.body))).toEqual(fixtures["VWCE.XETRA"]);
    });

    it("records soft per-asset failures without aborting the rest of the batch", async () => {
      const good = makeSecurity("AAPL.US");
      const invalidId = makeSecurity("not-a-valid-symbol");
      const missing = makeSecurity("MISSING.US");
      const badJson = makeSecurity("BADJSON.US");
      const flaky = makeSecurity("FLAKY.US");

      const requestedSymbols: Array<string> = [];

      const { stored, layer } = makeTestHarness({
        getEod: ({ symbol }) => {
          requestedSymbols.push(symbol);
          if (symbol === "AAPL.US") return Effect.succeed([sampleBar("2026-01-02", 240)]);
          if (symbol === "MISSING.US") return Effect.fail(new EodhdTickerNotFoundError({ symbol }));
          if (symbol === "BADJSON.US") return Effect.fail(new EodhdDecodeError({ cause: "bad" }));
          return Effect.fail(new EodhdTransportError({ status: 503, cause: "down" }));
        },
      });

      const summary = await Effect.runPromise(
        Effect.gen(function* () {
          const ingester = yield* EodPricesIngester;
          return yield* ingester.ingest({
            subjects: [good, invalidId, missing, badJson, flaky],
            from: FROM,
            to: TO,
          });
        }).pipe(Effect.provide(layer)),
      );

      // Invalid asset IDs fail before hitting EodhdClient
      expect(requestedSymbols).not.toContain("not-a-valid-symbol");

      expect(summary.succeeded).toHaveLength(1);
      expect(summary.succeeded[0]?.subject).toEqual(good);
      expect(stored.has("raw/eodhd/daily-eod-prices/AAPL.US.json")).toBe(true);
      expect(stored.size).toBe(1);

      const failureTagsById = new Map(
        summary.failed.map((f) => [f.subject.id, f.error._tag] as const),
      );
      expect(failureTagsById).toEqual(
        new Map([
          [invalidId.id, "IngestInvalidSymbolError"],
          [missing.id, "IngestNotFoundError"],
          [badJson.id, "IngestDecodeError"],
          [flaky.id, "IngestTransportError"],
        ]),
      );
      expect(summary.failed.every((f) => f.error.provider === "eodhd")).toBe(true);
    });

    it("aborts the batch on fatal IngestAuthError", async () => {
      const { stored, layer } = makeTestHarness({
        getEod: () => Effect.fail(new EodhdAuthError({ cause: "401" })),
      });

      const error = await Effect.runPromise(
        Effect.gen(function* () {
          const ingester = yield* EodPricesIngester;
          return yield* Effect.flip(
            ingester.ingest({
              subjects: [makeSecurity("AAPL.US"), makeSecurity("MSFT.US")],
              from: FROM,
              to: TO,
            }),
          );
        }).pipe(Effect.provide(layer)),
      );

      expect(error._tag).toBe("IngestAuthError");
      if (error._tag === "IngestAuthError") {
        expect(error.provider).toBe("eodhd");
      }
      expect(stored.size).toBe(0);
    });

    it("aborts the batch on fatal IngestQuotaExceededError", async () => {
      const { stored, layer } = makeTestHarness({
        getEod: () => Effect.fail(new EodhdQuotaExceededError({ cause: "402" })),
      });

      const error = await Effect.runPromise(
        Effect.gen(function* () {
          const ingester = yield* EodPricesIngester;
          return yield* Effect.flip(
            ingester.ingest({
              subjects: [makeSecurity("AAPL.US"), makeSecurity("MSFT.US")],
              from: FROM,
              to: TO,
            }),
          );
        }).pipe(Effect.provide(layer)),
      );

      expect(error._tag).toBe("IngestQuotaExceededError");
      if (error._tag === "IngestQuotaExceededError") {
        expect(error.provider).toBe("eodhd");
      }
      expect(stored.size).toBe(0);
    });

    it("aborts the batch on fatal StorageError", async () => {
      const { layer } = makeTestHarness({
        getEod: () => Effect.succeed([sampleBar("2026-01-02", 240)]),
        put: (key) => Effect.fail(new StorageError({ key, operation: "put", cause: "R2 down" })),
      });

      const error = await Effect.runPromise(
        Effect.gen(function* () {
          const ingester = yield* EodPricesIngester;
          return yield* Effect.flip(
            ingester.ingest({
              subjects: [makeSecurity("AAPL.US")],
              from: FROM,
              to: TO,
            }),
          );
        }).pipe(Effect.provide(layer)),
      );

      expect(error._tag).toBe("StorageError");
      if (error._tag === "StorageError") {
        expect(error.key).toBe("raw/eodhd/daily-eod-prices/AAPL.US.json");
      }
    });

    it("bounds in-flight requests to the configured concurrency", async () => {
      let inFlight = 0;
      let maxInFlight = 0;

      const { layer } = makeTestHarness({
        getEod: () =>
          Effect.gen(function* () {
            inFlight += 1;
            maxInFlight = Math.max(maxInFlight, inFlight);
            yield* Effect.sleep("5 millis");
            inFlight -= 1;
            return [];
          }),
      });

      const subjects = ["A.US", "B.US", "C.US", "D.US", "E.US", "F.US"].map((id) =>
        makeSecurity(id),
      );

      const summary = await Effect.runPromise(
        Effect.gen(function* () {
          const ingester = yield* EodPricesIngester;
          return yield* ingester.ingest({
            subjects,
            from: FROM,
            to: TO,
            concurrency: 2,
          });
        }).pipe(Effect.provide(layer)),
      );

      expect(summary.succeeded).toHaveLength(6);
      expect(maxInFlight).toBeLessThanOrEqual(2);
      expect(maxInFlight).toBe(2);
    });

    it("returns an empty summary when given no subjects", async () => {
      let called = false;

      const { stored, layer } = makeTestHarness({
        getEod: () => {
          called = true;
          return Effect.succeed([]);
        },
      });

      const summary = await Effect.runPromise(
        Effect.gen(function* () {
          const ingester = yield* EodPricesIngester;
          return yield* ingester.ingest({ subjects: [], from: FROM, to: TO });
        }).pipe(Effect.provide(layer)),
      );

      expect(summary).toEqual({ succeeded: [], failed: [] });
      expect(called).toBe(false);
      expect(stored.size).toBe(0);
    });
  });

  describe("eodhdFxRateIngesterLayer (FxRateIngester)", () => {
    it("fetches FOREX EOD bars and persists raw JSON to ObjectStore for each pair", async () => {
      const eurUsd = makeFxPair("EUR", "USD");
      const gbpEur = makeFxPair("GBP", "EUR");
      const requestedSymbols: Array<string> = [];
      const fixtures: Record<string, ReadonlyArray<EodhdEodPriceBar>> = {
        "EURUSD.FOREX": [sampleBar("2026-01-02", 1.17235), sampleBar("2026-01-05", 1.1728)],
        "GBPEUR.FOREX": [sampleBar("2026-01-02", 1.1984)],
      };

      const { stored, layer } = makeTestHarness({
        getEod: ({ symbol }) => {
          requestedSymbols.push(symbol);
          return Effect.succeed(fixtures[symbol] ?? []);
        },
      });

      const summary = await Effect.runPromise(
        Effect.gen(function* () {
          const ingester = yield* FxRateIngester;
          return yield* ingester.ingest({
            subjects: [eurUsd, gbpEur],
            from: FROM,
            to: TO,
          });
        }).pipe(Effect.provide(layer)),
      );

      expect(requestedSymbols).toEqual(["EURUSD.FOREX", "GBPEUR.FOREX"]);
      expect(summary.failed).toEqual([]);
      expect(summary.succeeded).toEqual([
        {
          _tag: "Succeeded",
          subject: eurUsd,
          key: "raw/eodhd/daily-fx-rates/EUR-USD.json",
          rowCount: 2,
        },
        {
          _tag: "Succeeded",
          subject: gbpEur,
          key: "raw/eodhd/daily-fx-rates/GBP-EUR.json",
          rowCount: 1,
        },
      ]);

      const eurUsdStored = stored.get("raw/eodhd/daily-fx-rates/EUR-USD.json");
      expect(eurUsdStored?.contentType).toBe("application/json");
      expect(JSON.parse(String(eurUsdStored?.body))).toEqual(fixtures["EURUSD.FOREX"]);

      const gbpEurStored = stored.get("raw/eodhd/daily-fx-rates/GBP-EUR.json");
      expect(gbpEurStored?.contentType).toBe("application/json");
      expect(JSON.parse(String(gbpEurStored?.body))).toEqual(fixtures["GBPEUR.FOREX"]);
    });

    it("records soft per-pair failures without aborting the rest of the batch", async () => {
      const eurUsd = makeFxPair("EUR", "USD");
      const missing = makeFxPair("XAF", "KPW");
      const badJson = makeFxPair("GBP", "USD");
      const flaky = makeFxPair("USD", "JPY");

      const { stored, layer } = makeTestHarness({
        getEod: ({ symbol }) => {
          if (symbol === "EURUSD.FOREX") return Effect.succeed([sampleBar("2026-01-02", 1.17)]);
          if (symbol === "XAFKPW.FOREX")
            return Effect.fail(new EodhdTickerNotFoundError({ symbol }));
          if (symbol === "GBPUSD.FOREX") return Effect.fail(new EodhdDecodeError({ cause: "bad" }));
          return Effect.fail(new EodhdTransportError({ status: 503, cause: "down" }));
        },
      });

      const summary = await Effect.runPromise(
        Effect.gen(function* () {
          const ingester = yield* FxRateIngester;
          return yield* ingester.ingest({
            subjects: [eurUsd, missing, badJson, flaky],
            from: FROM,
            to: TO,
          });
        }).pipe(Effect.provide(layer)),
      );

      expect(summary.succeeded).toHaveLength(1);
      expect(summary.succeeded[0]?.subject).toEqual(eurUsd);
      expect(stored.has("raw/eodhd/daily-fx-rates/EUR-USD.json")).toBe(true);
      expect(stored.size).toBe(1);

      const failureTagsByPair = new Map(
        summary.failed.map(
          (f) =>
            [`${f.subject.baseCurrency.iso}-${f.subject.quoteCurrency.iso}`, f.error._tag] as const,
        ),
      );
      expect(failureTagsByPair).toEqual(
        new Map([
          ["XAF-KPW", "IngestNotFoundError"],
          ["GBP-USD", "IngestDecodeError"],
          ["USD-JPY", "IngestTransportError"],
        ]),
      );
      expect(summary.failed.every((f) => f.error.provider === "eodhd")).toBe(true);
    });

    it("aborts the batch on fatal errors", async () => {
      const { stored, layer } = makeTestHarness({
        getEod: () => Effect.succeed([sampleBar("2026-01-02", 1.17)]),
        put: (key) => Effect.fail(new StorageError({ key, operation: "put", cause: "R2 down" })),
      });

      const error = await Effect.runPromise(
        Effect.gen(function* () {
          const ingester = yield* FxRateIngester;
          return yield* Effect.flip(
            ingester.ingest({
              subjects: [makeFxPair("EUR", "USD")],
              from: FROM,
              to: TO,
            }),
          );
        }).pipe(Effect.provide(layer)),
      );

      expect(error._tag).toBe("StorageError");
      if (error._tag === "StorageError") {
        expect(error.key).toBe("raw/eodhd/daily-fx-rates/EUR-USD.json");
      }
      expect(stored.size).toBe(0);
    });
  });
});
