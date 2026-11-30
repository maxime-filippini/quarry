import { AssetId, currencyFromCode, DailyEodTarget, IsoDate, SecurityAsset } from "@quarry/domain";
import { Effect, Layer, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { EodhdClient } from "#/providers/eodhd/client.ts";
import {
  EodhdAuthError,
  EodhdDecodeError,
  EodhdQuotaExceededError,
  EodhdTickerNotFoundError,
  EodhdTransportError,
} from "#/providers/eodhd/errors.ts";
import { EodhdIngester } from "#/providers/eodhd/ingestion.ts";
import type { EodhdEodPriceBar } from "#/providers/eodhd/schemas.ts";
import { ObjectStore, StorageError } from "#/storage.ts";

const FROM = Schema.decodeUnknownSync(IsoDate)("2026-01-02");
const TO = Schema.decodeUnknownSync(IsoDate)("2026-01-05");

const makeTarget = (id: string, name = id): DailyEodTarget =>
  DailyEodTarget.make({
    asset: SecurityAsset.make({
      id: Schema.decodeUnknownSync(AssetId)(id),
      name,
      quoteCurrency: currencyFromCode("USD"),
      kind: "equity",
      status: "active",
    }),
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

  const layer = EodhdIngester.layer.pipe(Layer.provide(deps));

  return { stored, layer };
};

describe("EodhdIngester", () => {
  it("fetches EOD bars and persists raw JSON to ObjectStore for each target", async () => {
    const aapl = makeTarget("AAPL.US", "Apple");
    const vwce = makeTarget("VWCE.XETRA", "Vanguard FTSE All-World");
    const fixtures: Record<string, ReadonlyArray<EodhdEodPriceBar>> = {
      "AAPL.US": [sampleBar("2026-01-02", 241.8), sampleBar("2026-01-05", 244.3)],
      "VWCE.XETRA": [sampleBar("2026-01-02", 130.5)],
    };

    const { stored, layer } = makeTestHarness({
      getEod: ({ symbol }) => Effect.succeed(fixtures[symbol] ?? []),
    });

    const summary = await Effect.runPromise(
      Effect.gen(function* () {
        const ingester = yield* EodhdIngester;
        return yield* ingester.ingestEod({
          targets: [aapl, vwce],
          from: FROM,
          to: TO,
        });
      }).pipe(Effect.provide(layer)),
    );

    expect(summary.failed).toEqual([]);
    expect(summary.succeeded).toEqual([
      {
        _tag: "Succeeded",
        target: aapl,
        key: "raw/eodhd/daily-eod-prices/AAPL.US.json",
        rowCount: 2,
      },
      {
        _tag: "Succeeded",
        target: vwce,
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
    const good = makeTarget("AAPL.US");
    const invalidId = makeTarget("not-a-valid-symbol");
    const missing = makeTarget("MISSING.US");
    const badJson = makeTarget("BADJSON.US");
    const flaky = makeTarget("FLAKY.US");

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
        const ingester = yield* EodhdIngester;
        return yield* ingester.ingestEod({
          targets: [good, invalidId, missing, badJson, flaky],
          from: FROM,
          to: TO,
        });
      }).pipe(Effect.provide(layer)),
    );

    // Invalid asset IDs fail before hitting EodhdClient
    expect(requestedSymbols).not.toContain("not-a-valid-symbol");

    expect(summary.succeeded).toHaveLength(1);
    expect(summary.succeeded[0]?.target).toEqual(good);
    expect(stored.has("raw/eodhd/daily-eod-prices/AAPL.US.json")).toBe(true);
    expect(stored.size).toBe(1);

    const failureTagsById = new Map(
      summary.failed.map((f) => [f.target.asset.id, f.error._tag] as const),
    );
    expect(failureTagsById).toEqual(
      new Map([
        [invalidId.asset.id, "EodhdInvalidSymbolError"],
        [missing.asset.id, "EodhdTickerNotFoundError"],
        [badJson.asset.id, "EodhdDecodeError"],
        [flaky.asset.id, "EodhdTransportError"],
      ]),
    );
  });

  it("aborts the batch on fatal EodhdAuthError", async () => {
    const { stored, layer } = makeTestHarness({
      getEod: () => Effect.fail(new EodhdAuthError({ cause: "401" })),
    });

    const error = await Effect.runPromise(
      Effect.gen(function* () {
        const ingester = yield* EodhdIngester;
        return yield* Effect.flip(
          ingester.ingestEod({
            targets: [makeTarget("AAPL.US"), makeTarget("MSFT.US")],
            from: FROM,
            to: TO,
          }),
        );
      }).pipe(Effect.provide(layer)),
    );

    expect(error._tag).toBe("EodhdAuthError");
    expect(stored.size).toBe(0);
  });

  it("aborts the batch on fatal EodhdQuotaExceededError", async () => {
    const { stored, layer } = makeTestHarness({
      getEod: () => Effect.fail(new EodhdQuotaExceededError({ cause: "402" })),
    });

    const error = await Effect.runPromise(
      Effect.gen(function* () {
        const ingester = yield* EodhdIngester;
        return yield* Effect.flip(
          ingester.ingestEod({
            targets: [makeTarget("AAPL.US"), makeTarget("MSFT.US")],
            from: FROM,
            to: TO,
          }),
        );
      }).pipe(Effect.provide(layer)),
    );

    expect(error._tag).toBe("EodhdQuotaExceededError");
    expect(stored.size).toBe(0);
  });

  it("aborts the batch on fatal StorageError", async () => {
    const { layer } = makeTestHarness({
      getEod: () => Effect.succeed([sampleBar("2026-01-02", 240)]),
      put: (key) => Effect.fail(new StorageError({ key, operation: "put", cause: "R2 down" })),
    });

    const error = await Effect.runPromise(
      Effect.gen(function* () {
        const ingester = yield* EodhdIngester;
        return yield* Effect.flip(
          ingester.ingestEod({
            targets: [makeTarget("AAPL.US")],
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

    const targets = ["A.US", "B.US", "C.US", "D.US", "E.US", "F.US"].map((id) => makeTarget(id));

    const summary = await Effect.runPromise(
      Effect.gen(function* () {
        const ingester = yield* EodhdIngester;
        return yield* ingester.ingestEod({
          targets,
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

  it("returns an empty summary when given no targets", async () => {
    let called = false;

    const { stored, layer } = makeTestHarness({
      getEod: () => {
        called = true;
        return Effect.succeed([]);
      },
    });

    const summary = await Effect.runPromise(
      Effect.gen(function* () {
        const ingester = yield* EodhdIngester;
        return yield* ingester.ingestEod({ targets: [], from: FROM, to: TO });
      }).pipe(Effect.provide(layer)),
    );

    expect(summary).toEqual({ succeeded: [], failed: [] });
    expect(called).toBe(false);
    expect(stored.size).toBe(0);
  });
});
