import { IsoDate } from "@quarry/domain";
import { Effect, Layer, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { fetchFromEodhd, mapEodhdError } from "#/providers/eodhd/adapter.ts";
import { EodhdClient } from "#/providers/eodhd/client.ts";
import {
  EodhdAuthError,
  EodhdDecodeError,
  EodhdQuotaExceededError,
  EodhdTickerNotFoundError,
  EodhdTransportError,
} from "#/providers/eodhd/errors.ts";
import { type EodhdEodPriceBar, EodhdSymbol } from "#/providers/eodhd/schemas.ts";

const decodeDate = Schema.decodeUnknownSync(IsoDate);
const decodeEodhdSymbol = Schema.decodeUnknownSync(EodhdSymbol);

const FROM = decodeDate("2026-01-02");
const TO = decodeDate("2026-01-05");
const SYMBOL = decodeEodhdSymbol("AAPL.US");

const sampleBar: EodhdEodPriceBar = {
  date: FROM,
  open: 240,
  high: 242,
  low: 239,
  close: 241.8,
  adjusted_close: 241.8,
  volume: 1_000,
};

describe("EODHD adapter", () => {
  it("fetches EOD bars and serializes them into a FetchPayload", async () => {
    const clientLayer = Layer.succeed(
      EodhdClient,
      EodhdClient.of({
        getEod: ({ symbol, from, to }) => {
          expect(symbol).toBe(SYMBOL);
          expect(from).toBe(FROM);
          expect(to).toBe(TO);
          return Effect.succeed([sampleBar]);
        },
      }),
    );

    const payload = await Effect.runPromise(
      fetchFromEodhd({
        symbol: SYMBOL,
        request: { datasetId: "eod_prices", params: { from: FROM, to: TO } },
      }).pipe(Effect.provide(clientLayer)),
    );

    expect(payload.contentType).toBe("application/json");
    expect(payload.rowCount).toBe(1);
    expect(JSON.parse(String(payload.body))).toEqual([sampleBar]);
  });

  it("maps every EodhdError variant to its provider-agnostic FetchError", () => {
    expect(mapEodhdError(new EodhdAuthError({ cause: "401" }))._tag).toBe("FetchAuthError");
    expect(mapEodhdError(new EodhdQuotaExceededError({ cause: "402" }))._tag).toBe(
      "FetchQuotaExceededError",
    );

    const notFound = mapEodhdError(new EodhdTickerNotFoundError({ symbol: SYMBOL }));
    expect(notFound._tag).toBe("FetchNotFoundError");
    if (notFound._tag === "FetchNotFoundError") {
      expect(notFound.provider).toBe("eodhd");
      expect(notFound.symbol).toBe("AAPL.US");
    }

    expect(mapEodhdError(new EodhdDecodeError({ cause: "bad" }))._tag).toBe("FetchDecodeError");

    const transport = mapEodhdError(new EodhdTransportError({ status: 503, cause: "down" }));
    expect(transport._tag).toBe("FetchTransportError");
    if (transport._tag === "FetchTransportError") {
      expect(transport.status).toBe(503);
    }
  });
});
