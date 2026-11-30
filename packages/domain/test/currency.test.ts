import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { Currency, CurrencyFromCode, currencyFromCode } from "#/currency.ts";

const decodeCurrency = Schema.decodeUnknownSync(Currency);
const decodeFromCode = Schema.decodeUnknownSync(CurrencyFromCode);
const encodeToCode = Schema.encodeSync(CurrencyFromCode);

describe("Currency", () => {
  it("accepts a matching ISO 4217 code and name", () => {
    expect(decodeCurrency({ iso: "USD", name: "US Dollar" })).toEqual({
      iso: "USD",
      name: "US Dollar",
    });
  });

  it("rejects mismatched ISO code and name", () => {
    expect(() => decodeCurrency({ iso: "USD", name: "Euro" })).toThrow();
  });

  it("rejects unknown currency codes", () => {
    expect(() => decodeCurrency({ iso: "ZZZ", name: "US Dollar" })).toThrow();
  });
});

describe("CurrencyFromCode", () => {
  it("round-trips between ISO code and Currency object", () => {
    const eur = decodeFromCode("EUR");
    expect(eur).toEqual(currencyFromCode("EUR"));
    expect(eur).toEqual({ iso: "EUR", name: "Euro" });
    expect(encodeToCode(eur)).toBe("EUR");
  });

  it("rejects invalid codes", () => {
    expect(() => decodeFromCode("INVALID")).toThrow();
  });
});
