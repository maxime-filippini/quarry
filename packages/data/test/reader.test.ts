import { NodeServices } from "@effect/platform-node";
import { AssetId, currencyFromCode, FxPair, marketDatasetKey, SecurityAsset } from "@quarry/domain";
import { Effect, FileSystem, Layer, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { DatasetReader } from "#/reader.ts";
import { makeFsObjectStoreLayer, ObjectStore, StorageError } from "#/storage.ts";
import { DatasetWriter } from "#/writer.ts";

const decodeAssetId = Schema.decodeUnknownSync(AssetId);

const aapl = SecurityAsset.make({
  id: decodeAssetId("AAPL"),
  name: "Apple Inc.",
  quoteCurrency: currencyFromCode("USD"),
  kind: "equity",
  status: "active",
});

const eurUsd = FxPair.make({
  baseCurrency: currencyFromCode("EUR"),
  quoteCurrency: currencyFromCode("USD"),
});

const runWithTempDatasetStore = <A, E>(
  program: () => Effect.Effect<A, E, DatasetWriter | DatasetReader | ObjectStore>,
) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const rootDir = yield* fs.makeTempDirectoryScoped({ prefix: "quarry-reader-test-" });
        const storeLayer = makeFsObjectStoreLayer(rootDir);
        const appLayer = Layer.mergeAll(
          storeLayer,
          DatasetWriter.layer.pipe(Layer.provide(storeLayer)),
          DatasetReader.layer.pipe(Layer.provide(storeLayer)),
        );
        return yield* program().pipe(Effect.provide(appLayer));
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

describe("DatasetReader", () => {
  it("reads and normalizes EOD prices written by DatasetWriter, preserving null fields", async () => {
    const rawBars = [
      {
        date: "2026-01-02",
        open: 240.5,
        high: 243.0,
        low: 239.8,
        close: 241.8,
        adjusted_close: 241.8,
        volume: 1_000,
      },
      {
        date: "2026-01-05",
        open: null,
        high: null,
        low: null,
        close: 244.3,
        adjusted_close: null,
        volume: 0,
      },
    ];

    const result = await runWithTempDatasetStore(() =>
      Effect.gen(function* () {
        const writer = yield* DatasetWriter;
        const reader = yield* DatasetReader;

        yield* writer.write({
          key: marketDatasetKey("eod_prices", aapl),
          providerId: "eodhd",
          payload: {
            body: JSON.stringify(rawBars),
            contentType: "application/json",
            rowCount: rawBars.length,
          },
        });

        return yield* reader.read({
          datasetId: "eod_prices",
          subject: aapl,
          providerId: "eodhd",
        });
      }),
    );

    expect(result.rejected).toEqual([]);
    expect(result.dataset._tag).toBe("eod_prices");
    expect(result.dataset.subject).toEqual(aapl);
    expect(result.dataset.providerId).toBe("eodhd");
    expect(result.dataset.observations).toEqual([
      {
        date: "2026-01-02",
        open: 240.5,
        high: 243.0,
        low: 239.8,
        close: 241.8,
        adjustedClose: 241.8,
        volume: 1_000,
      },
      {
        date: "2026-01-05",
        open: null,
        high: null,
        low: null,
        close: 244.3,
        adjustedClose: null,
        volume: 0,
      },
    ]);
  });

  it("reads and normalizes FX rates written by DatasetWriter", async () => {
    const rawBars = [
      {
        date: "2026-01-02",
        open: 1.08,
        high: 1.09,
        low: 1.07,
        close: 1.085,
        adjusted_close: 1.085,
        volume: 0,
      },
      {
        date: "2026-01-05",
        open: null,
        high: null,
        low: null,
        close: 1.092,
        adjusted_close: null,
        volume: null,
      },
    ];

    const result = await runWithTempDatasetStore(() =>
      Effect.gen(function* () {
        const writer = yield* DatasetWriter;
        const reader = yield* DatasetReader;

        yield* writer.write({
          key: marketDatasetKey("fx_rate", eurUsd),
          providerId: "eodhd",
          payload: {
            body: JSON.stringify(rawBars),
            contentType: "application/json",
            rowCount: rawBars.length,
          },
        });

        return yield* reader.read({
          datasetId: "fx_rate",
          subject: eurUsd,
          providerId: "eodhd",
        });
      }),
    );

    expect(result.rejected).toEqual([]);
    expect(result.dataset._tag).toBe("fx_rate");
    expect(result.dataset.subject).toEqual(eurUsd);
    expect(result.dataset.providerId).toBe("eodhd");
    expect(result.dataset.observations).toEqual([
      { date: "2026-01-02", rate: 1.085 },
      { date: "2026-01-05", rate: 1.092 },
    ]);
  });

  it("returns valid observations and accumulates invalid rows in rejected", async () => {
    const rawBars = [
      {
        date: "2026-01-02",
        open: 240.0,
        high: 242.0,
        low: 239.0,
        close: 241.5,
        adjusted_close: 241.5,
        volume: 500,
      },
      // Missing close (null)
      {
        date: "2026-01-03",
        open: 241.0,
        high: 242.0,
        low: 240.0,
        close: null,
        adjusted_close: null,
        volume: 100,
      },
      // Non-positive close
      {
        date: "2026-01-04",
        open: 241.0,
        high: 242.0,
        low: 240.0,
        close: 0,
        adjusted_close: null,
        volume: 100,
      },
      // Malformed date
      {
        date: "not-a-date",
        open: 241.0,
        high: 242.0,
        low: 240.0,
        close: 241.5,
        adjusted_close: null,
        volume: 100,
      },
      // Negative volume
      {
        date: "2026-01-05",
        open: 241.0,
        high: 242.0,
        low: 240.0,
        close: 241.5,
        adjusted_close: null,
        volume: -10,
      },
      // Valid row
      {
        date: "2026-01-06",
        open: null,
        high: null,
        low: null,
        close: 245.0,
        adjusted_close: null,
        volume: null,
      },
    ];

    const result = await runWithTempDatasetStore(() =>
      Effect.gen(function* () {
        const writer = yield* DatasetWriter;
        const reader = yield* DatasetReader;

        yield* writer.write({
          key: marketDatasetKey("eod_prices", aapl),
          providerId: "eodhd",
          payload: {
            body: JSON.stringify(rawBars),
            contentType: "application/json",
            rowCount: rawBars.length,
          },
        });

        return yield* reader.read({
          datasetId: "eod_prices",
          subject: aapl,
          providerId: "eodhd",
        });
      }),
    );

    expect(result.dataset.observations).toHaveLength(2);
    expect(result.dataset.observations.map((o) => o.date)).toEqual(["2026-01-02", "2026-01-06"]);

    expect(result.rejected).toHaveLength(4);
    expect(result.rejected.map((r) => r.index)).toEqual([1, 2, 3, 4]);
    expect(result.rejected[0]?.raw).toEqual(rawBars[1]);
    expect(result.rejected[0]?.reason.length).toBeGreaterThan(0);
    expect(result.rejected[0]?.cause).toBeDefined();
  });

  it("fails with DatasetNotFoundError when the object does not exist", async () => {
    const error = await runWithTempDatasetStore(() =>
      Effect.gen(function* () {
        const reader = yield* DatasetReader;
        return yield* Effect.flip(
          reader.read({
            datasetId: "eod_prices",
            subject: aapl,
            providerId: "eodhd",
          }),
        );
      }),
    );

    expect(error._tag).toBe("DatasetNotFoundError");
    if (error._tag === "DatasetNotFoundError") {
      expect(error.key).toBe("raw/eodhd/daily-eod-prices/AAPL.json");
      expect(error.providerId).toBe("eodhd");
      expect(error.datasetId).toBe("eod_prices");
    }
  });

  it("fails with DatasetDecodeError on malformed JSON, non-array JSON, or duplicate dates", async () => {
    const { malformedError, nonArrayError, duplicateDateError } = await runWithTempDatasetStore(
      () =>
        Effect.gen(function* () {
          const store = yield* ObjectStore;
          const reader = yield* DatasetReader;
          const storageKey = "raw/eodhd/daily-eod-prices/AAPL.json";

          yield* store.put(storageKey, "{ not valid json");
          const malformedError = yield* Effect.flip(
            reader.read({ datasetId: "eod_prices", subject: aapl, providerId: "eodhd" }),
          );

          yield* store.put(storageKey, JSON.stringify({ unexpected: "object" }));
          const nonArrayError = yield* Effect.flip(
            reader.read({ datasetId: "eod_prices", subject: aapl, providerId: "eodhd" }),
          );

          yield* store.put(
            storageKey,
            JSON.stringify([
              {
                date: "2026-01-02",
                open: null,
                high: null,
                low: null,
                close: 241.8,
                adjusted_close: null,
                volume: null,
              },
              {
                date: "2026-01-02",
                open: null,
                high: null,
                low: null,
                close: 242.0,
                adjusted_close: null,
                volume: null,
              },
            ]),
          );
          const duplicateDateError = yield* Effect.flip(
            reader.read({ datasetId: "eod_prices", subject: aapl, providerId: "eodhd" }),
          );

          return { malformedError, nonArrayError, duplicateDateError };
        }),
    );

    for (const error of [malformedError, nonArrayError, duplicateDateError]) {
      expect(error._tag).toBe("DatasetDecodeError");
      if (error._tag === "DatasetDecodeError") {
        expect(error.key).toBe("raw/eodhd/daily-eod-prices/AAPL.json");
        expect(error.providerId).toBe("eodhd");
        expect(error.datasetId).toBe("eod_prices");
      }
    }
  });

  it("maps ObjectStore StorageError failures to ReadError", async () => {
    const failingStoreLayer = Layer.succeed(
      ObjectStore,
      ObjectStore.of({
        get: (key) => Effect.fail(new StorageError({ key, operation: "get", cause: "R2 down" })),
        put: (key) => Effect.fail(new StorageError({ key, operation: "put", cause: "R2 down" })),
      }),
    );

    const readerLayer = DatasetReader.layer.pipe(Layer.provide(failingStoreLayer));

    const error = await Effect.runPromise(
      Effect.gen(function* () {
        const reader = yield* DatasetReader;
        return yield* Effect.flip(
          reader.read({ datasetId: "eod_prices", subject: aapl, providerId: "eodhd" }),
        );
      }).pipe(Effect.provide(readerLayer)),
    );

    expect(error._tag).toBe("ReadError");
    if (error._tag === "ReadError") {
      expect(error.key).toBe("raw/eodhd/daily-eod-prices/AAPL.json");
      expect(error.cause).toBeInstanceOf(StorageError);
    }
  });
});
