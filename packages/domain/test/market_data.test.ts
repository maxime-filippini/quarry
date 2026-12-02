import { Effect, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { AssetId, CashAsset, SecurityAsset } from "#/asset.ts";
import { currencyFromCode } from "#/currency.ts";
import { DataProviderId } from "#/data_provider.ts";
import { IsoDate } from "#/date.ts";
import { EodPricesDataset, eodPricesDatasetDefinition } from "#/market_data/datasets/eod_prices.ts";
import {
  FxPair,
  FxPairFromString,
  FxRateDataset,
  fxRateDatasetDefinition,
} from "#/market_data/datasets/fx_rate.ts";
import {
  MARKET_DATASETS,
  MarketDataset,
  MarketDatasetId,
  marketDatasetKey,
  MarketDatasetRequest,
  validateDatasetForAsset,
} from "#/market_data/index.ts";
import {
  portfoliosSubjectsForDataset,
  portfolioSubjectsForDataset,
} from "#/market_data/requirements.ts";
import {
  CashHolding,
  HoldingSnapshot,
  Portfolio,
  PortfolioId,
  SecurityHolding,
} from "#/portfolio.ts";

const decodeDate = Schema.decodeUnknownSync(IsoDate);
const decodeAssetId = Schema.decodeUnknownSync(AssetId);
const decodeProviderId = Schema.decodeUnknownSync(DataProviderId);
const decodePortfolioId = Schema.decodeUnknownSync(PortfolioId);
const decodeEodPricesDataset = Schema.decodeUnknownSync(EodPricesDataset);
const decodeFxPair = Schema.decodeUnknownSync(FxPair);
const decodeFxPairFromString = Schema.decodeUnknownSync(FxPairFromString);
const encodeFxPairToString = Schema.encodeSync(FxPairFromString);
const decodeFxRateDataset = Schema.decodeUnknownSync(FxRateDataset);
const decodeDatasetId = Schema.decodeUnknownSync(MarketDatasetId);

const usd = currencyFromCode("USD");
const eur = currencyFromCode("EUR");
const gbp = currencyFromCode("GBP");

const aapl = SecurityAsset.make({
  id: decodeAssetId("AAPL.US"),
  name: "Apple",
  quoteCurrency: usd,
  kind: "equity",
  status: "active",
});

const vwce = SecurityAsset.make({
  id: decodeAssetId("VWCE.XETRA"),
  name: "Vanguard FTSE All-World",
  quoteCurrency: eur,
  kind: "etf",
  status: "active",
});

const gbpCash = CashAsset.make({
  id: decodeAssetId("CASH:GBP"),
  name: "GBP Cash",
  quoteCurrency: gbp,
  kind: "cash",
});

const eurCash = CashAsset.make({
  id: decodeAssetId("CASH:EUR"),
  name: "EUR Cash",
  quoteCurrency: eur,
  kind: "cash",
});

describe("EodPricesDataset", () => {
  it("accepts valid observations including zero volume and nullable fields", () => {
    const dataset = decodeEodPricesDataset({
      _tag: "eod_prices",
      subject: aapl,
      providerId: decodeProviderId("eodhd"),
      observations: [
        {
          date: decodeDate("2026-01-02"),
          open: null,
          high: null,
          low: null,
          close: 241.8,
          adjustedClose: null,
          volume: 0,
        },
        {
          date: decodeDate("2026-01-05"),
          open: 242,
          high: 245,
          low: 241,
          close: 244.3,
          adjustedClose: 244.3,
          volume: 10_000,
        },
      ],
    });

    expect(dataset.observations).toHaveLength(2);
  });

  it("rejects duplicate dates, non-positive close, and negative volume", () => {
    const nullBar = (date: string, close: number, volume: number | null = null) => ({
      date: decodeDate(date),
      open: null,
      high: null,
      low: null,
      close,
      adjustedClose: null,
      volume,
    });

    expect(() =>
      decodeEodPricesDataset({
        _tag: "eod_prices",
        subject: aapl,
        providerId: decodeProviderId("eodhd"),
        observations: [nullBar("2026-01-02", 240), nullBar("2026-01-02", 241)],
      }),
    ).toThrow(/Duplicate date in EOD price series/);

    expect(() =>
      decodeEodPricesDataset({
        _tag: "eod_prices",
        subject: aapl,
        providerId: decodeProviderId("eodhd"),
        observations: [nullBar("2026-01-02", 0)],
      }),
    ).toThrow();

    expect(() =>
      decodeEodPricesDataset({
        _tag: "eod_prices",
        subject: aapl,
        providerId: decodeProviderId("eodhd"),
        observations: [nullBar("2026-01-02", 240, -1)],
      }),
    ).toThrow();
  });
});

describe("FxPair, FxPairFromString, and FxRateDataset", () => {
  it("rejects an FX pair with identical base and quote currencies", () => {
    expect(() => decodeFxPair({ baseCurrency: eur, quoteCurrency: eur })).toThrow(
      /base and quote currencies must differ/,
    );
  });

  it("round-trips valid BASE-QUOTE strings via FxPairFromString", () => {
    const pair = decodeFxPairFromString("EUR-USD");
    expect(pair).toEqual({ baseCurrency: eur, quoteCurrency: usd });
    expect(encodeFxPairToString(pair)).toBe("EUR-USD");
  });

  it("rejects malformed, unknown-currency, or identical-currency FX pair strings", () => {
    expect(() => decodeFxPairFromString("EURUSD")).toThrow(/BASE-QUOTE/);
    expect(() => decodeFxPairFromString("eur-usd")).toThrow(/BASE-QUOTE/);
    expect(() => decodeFxPairFromString("XXX-USD")).toThrow(/ISO 4217/);
    expect(() => decodeFxPairFromString("USD-USD")).toThrow(
      /base and quote currencies must differ/,
    );
  });

  it("rejects duplicate dates and non-positive rates", () => {
    const pair = decodeFxPair({ baseCurrency: usd, quoteCurrency: eur });

    expect(() =>
      decodeFxRateDataset({
        _tag: "fx_rate",
        subject: pair,
        providerId: decodeProviderId("ecb"),
        observations: [
          { date: decodeDate("2026-01-02"), rate: 0.92 },
          { date: decodeDate("2026-01-02"), rate: 0.93 },
        ],
      }),
    ).toThrow(/Duplicate date in FX rate series/);

    expect(() =>
      decodeFxRateDataset({
        _tag: "fx_rate",
        subject: pair,
        providerId: decodeProviderId("ecb"),
        observations: [{ date: decodeDate("2026-01-02"), rate: 0 }],
      }),
    ).toThrow();
  });
});

describe("MARKET_DATASETS and marketDatasetKey", () => {
  it("exposes discrete dataset IDs and produces canonical keys per dataset and subject", () => {
    expect(Object.keys(MARKET_DATASETS)).toEqual(["eod_prices", "fx_rate"]);
    expect(MarketDataset.discriminants).toEqual(Object.keys(MARKET_DATASETS));
    expect(decodeDatasetId("eod_prices")).toBe("eod_prices");
    expect(decodeDatasetId("fx_rate")).toBe("fx_rate");
    expect(() => decodeDatasetId("unknown")).toThrow();

    expect(marketDatasetKey("eod_prices", aapl)).toBe("daily-eod-prices/AAPL.US");
    expect(
      marketDatasetKey("fx_rate", decodeFxPair({ baseCurrency: usd, quoteCurrency: eur })),
    ).toBe("daily-fx-rates/USD-EUR");
  });
});

describe("portfolio subject extractors", () => {
  const eurPortfolio = Portfolio.make({
    id: decodePortfolioId("p-eur"),
    name: "EUR Portfolio",
    baseCurrency: eur,
    snapshots: [
      HoldingSnapshot.make({
        date: decodeDate("2026-01-02"),
        holdings: [
          SecurityHolding.make({ asset: aapl, quantity: 10n }),
          SecurityHolding.make({ asset: vwce, quantity: 50n }),
          CashHolding.make({ asset: gbpCash, quantity: 200 }),
          CashHolding.make({ asset: eurCash, quantity: 1_000 }),
        ],
      }),
      HoldingSnapshot.make({
        date: decodeDate("2026-01-05"),
        holdings: [
          // Repeated AAPL across snapshots should be deduplicated
          SecurityHolding.make({ asset: aapl, quantity: 12n }),
        ],
      }),
    ],
    status: "active",
    createdAt: decodeDate("2026-01-01"),
  });

  const usdPortfolio = Portfolio.make({
    id: decodePortfolioId("p-usd"),
    name: "USD Portfolio",
    baseCurrency: usd,
    snapshots: [
      HoldingSnapshot.make({
        date: decodeDate("2026-01-02"),
        holdings: [
          SecurityHolding.make({ asset: aapl, quantity: 5n }),
          SecurityHolding.make({ asset: vwce, quantity: 20n }),
        ],
      }),
    ],
    status: "active",
    createdAt: decodeDate("2026-01-01"),
  });

  it("extracts deduplicated eod_prices subjects for securities only (ignoring cash)", () => {
    const subjects = portfolioSubjectsForDataset(eurPortfolio, "eod_prices");
    expect(subjects.map((asset) => asset.id)).toEqual(["AAPL.US", "VWCE.XETRA"]);
  });

  it("extracts deduplicated fx_rate subjects only when holding quote currency differs from base currency", () => {
    const subjects = portfolioSubjectsForDataset(eurPortfolio, "fx_rate");
    expect(subjects.map((pair) => `${pair.baseCurrency.iso}-${pair.quoteCurrency.iso}`)).toEqual([
      "USD-EUR",
      "GBP-EUR",
    ]);
  });

  it("deduplicates subjects across multiple portfolios", () => {
    const eodSubjects = portfoliosSubjectsForDataset([eurPortfolio, usdPortfolio], "eod_prices");
    expect(eodSubjects.map((asset) => asset.id)).toEqual(["AAPL.US", "VWCE.XETRA"]);

    const fxSubjects = portfoliosSubjectsForDataset([eurPortfolio, usdPortfolio], "fx_rate");
    expect(fxSubjects.map((pair) => `${pair.baseCurrency.iso}-${pair.quoteCurrency.iso}`)).toEqual([
      "USD-EUR",
      "GBP-EUR",
      "EUR-USD",
    ]);
  });
});

describe("validateDatasetForAsset and MarketDatasetRequest", () => {
  it("succeeds and narrows valid security assets for eod_prices", () => {
    const subject = Effect.runSync(validateDatasetForAsset(aapl, eodPricesDatasetDefinition));
    expect(subject).toEqual(aapl);
  });

  it("fails with InvalidDatasetForAssetError for incompatible assets", () => {
    const cashError = Effect.runSync(
      Effect.flip(validateDatasetForAsset(gbpCash, eodPricesDatasetDefinition)),
    );
    expect(cashError._tag).toBe("InvalidDatasetForAssetError");
    expect(cashError.assetId).toBe(gbpCash.id);
    expect(cashError.assetKind).toBe("cash");
    expect(cashError.datasetId).toBe("eod_prices");

    const fxError = Effect.runSync(
      Effect.flip(validateDatasetForAsset(aapl, fxRateDatasetDefinition)),
    );
    expect(fxError._tag).toBe("InvalidDatasetForAssetError");
    expect(fxError.datasetId).toBe("fx_rate");
  });

  it("decodes valid MarketDatasetRequest payloads", () => {
    const decodeRequest = Schema.decodeUnknownSync(MarketDatasetRequest);
    const req = decodeRequest({
      datasetId: "eod_prices",
      params: { from: "2026-01-02", to: "2026-01-05" },
    });
    expect(req.datasetId).toBe("eod_prices");
    expect(req.params).toEqual({ from: "2026-01-02", to: "2026-01-05" });
    expect(() =>
      decodeRequest({ datasetId: "eod_prices", params: { from: "not-a-date", to: "2026-01-05" } }),
    ).toThrow();
  });
});
