import { currencyFromCode, FxPair } from "@quarry/domain";
import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { EodhdEodPriceBar, EodhdSymbol, fxPairToEodhdSymbol } from "#/providers/eodhd/schemas.ts";

const decodeSymbol = Schema.decodeUnknownSync(EodhdSymbol);
const decodeBar = Schema.decodeUnknownSync(EodhdEodPriceBar);

describe("fxPairToEodhdSymbol", () => {
  it.each([
    ["EUR", "USD", "EURUSD.FOREX"],
    ["USD", "EUR", "USDEUR.FOREX"],
    ["GBP", "JPY", "GBPJPY.FOREX"],
  ] as const)("maps %s/%s to %s", (base, quote, expected) => {
    const pair = FxPair.make({
      baseCurrency: currencyFromCode(base),
      quoteCurrency: currencyFromCode(quote),
    });
    expect(fxPairToEodhdSymbol(pair)).toBe(expected);
  });
});

describe("EodhdSymbol", () => {
  it.each(["AAPL.US", "BRK-B.US", "VWCE.XETRA", "0700.HK", "EURUSD.FOREX", "GSPC.INDX"])(
    "accepts valid symbol %s",
    (input) => {
      expect(decodeSymbol(input)).toBe(input);
    },
  );

  it.each(["", "AAPL", "aapl.us", "AAPL.", ".US", "AAPL/US", "AAPL .US", "-AAPL.US"])(
    "rejects invalid symbol %j",
    (input) => {
      expect(() => decodeSymbol(input)).toThrow();
    },
  );
});

describe("EodhdEodPriceBar", () => {
  it("decodes a full EOD bar", () => {
    const bar = decodeBar({
      date: "2026-01-02",
      open: 240.25,
      high: 242.5,
      low: 239.1,
      close: 241.8,
      adjusted_close: 241.8,
      volume: 45_120_300,
    });

    expect(bar).toEqual({
      date: "2026-01-02",
      open: 240.25,
      high: 242.5,
      low: 239.1,
      close: 241.8,
      adjusted_close: 241.8,
      volume: 45_120_300,
    });
  });

  it("allows null values on all price and volume fields", () => {
    const bar = decodeBar({
      date: "2026-01-01",
      open: null,
      high: null,
      low: null,
      close: null,
      adjusted_close: null,
      volume: null,
    });

    expect(bar.close).toBeNull();
    expect(bar.volume).toBeNull();
  });

  it("rejects an invalid calendar date", () => {
    expect(() =>
      decodeBar({
        date: "2026-02-30",
        open: null,
        high: null,
        low: null,
        close: 100,
        adjusted_close: 100,
        volume: 1000,
      }),
    ).toThrow();
  });
});
