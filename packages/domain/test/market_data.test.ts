import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { AssetId, CashAsset, SecurityAsset } from "#/asset.ts";
import { currencyFromCode } from "#/currency.ts";
import { DataProviderId } from "#/data_provider.ts";
import { IsoDate } from "#/date.ts";
import { DailyEodDataset, DailyEodTarget } from "#/market_data/datasets/daily_eod.ts";
import { FxPair, FxRateDataset, FxRateTarget } from "#/market_data/datasets/fx_rate.ts";
import { marketDatasetKey } from "#/market_data/index.ts";
import {
  portfoliosTargetsForDataset,
  portfolioTargetsForDataset,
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
const decodeDailyEodDataset = Schema.decodeUnknownSync(DailyEodDataset);
const decodeFxPair = Schema.decodeUnknownSync(FxPair);
const decodeFxRateDataset = Schema.decodeUnknownSync(FxRateDataset);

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

describe("DailyEodDataset", () => {
  it("accepts valid observations including zero volume and omitted optional fields", () => {
    const dataset = decodeDailyEodDataset({
      _tag: "DailyEod",
      asset: aapl,
      providerId: decodeProviderId("eodhd"),
      observations: [
        { date: decodeDate("2026-01-02"), close: 241.8, volume: 0 },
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
    expect(() =>
      decodeDailyEodDataset({
        _tag: "DailyEod",
        asset: aapl,
        providerId: decodeProviderId("eodhd"),
        observations: [
          { date: decodeDate("2026-01-02"), close: 240 },
          { date: decodeDate("2026-01-02"), close: 241 },
        ],
      }),
    ).toThrow(/Duplicate date in EOD price series/);

    expect(() =>
      decodeDailyEodDataset({
        _tag: "DailyEod",
        asset: aapl,
        providerId: decodeProviderId("eodhd"),
        observations: [{ date: decodeDate("2026-01-02"), close: 0 }],
      }),
    ).toThrow();

    expect(() =>
      decodeDailyEodDataset({
        _tag: "DailyEod",
        asset: aapl,
        providerId: decodeProviderId("eodhd"),
        observations: [{ date: decodeDate("2026-01-02"), close: 240, volume: -1 }],
      }),
    ).toThrow();
  });
});

describe("FxPair and FxRateDataset", () => {
  it("rejects an FX pair with identical base and quote currencies", () => {
    expect(() => decodeFxPair({ baseCurrency: eur, quoteCurrency: eur })).toThrow(
      /base and quote currencies must differ/,
    );
  });

  it("rejects duplicate dates and non-positive rates", () => {
    const pair = decodeFxPair({ baseCurrency: usd, quoteCurrency: eur });

    expect(() =>
      decodeFxRateDataset({
        _tag: "FxRate",
        pair,
        providerId: decodeProviderId("ecb"),
        observations: [
          { date: decodeDate("2026-01-02"), rate: 0.92 },
          { date: decodeDate("2026-01-02"), rate: 0.93 },
        ],
      }),
    ).toThrow(/Duplicate date in FX rate series/);

    expect(() =>
      decodeFxRateDataset({
        _tag: "FxRate",
        pair,
        providerId: decodeProviderId("ecb"),
        observations: [{ date: decodeDate("2026-01-02"), rate: 0 }],
      }),
    ).toThrow();
  });
});

describe("marketDatasetKey", () => {
  it("produces canonical keys for DailyEod and FxRate targets", () => {
    expect(marketDatasetKey(DailyEodTarget.make({ asset: aapl }))).toBe("daily-eod-prices/AAPL.US");
    expect(
      marketDatasetKey(
        FxRateTarget.make({ pair: decodeFxPair({ baseCurrency: usd, quoteCurrency: eur }) }),
      ),
    ).toBe("daily-fx-rates/USD-EUR");
  });
});

describe("portfolio target extractors", () => {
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

  it("extracts deduplicated DailyEod targets for securities only (ignoring cash)", () => {
    const targets = portfolioTargetsForDataset(eurPortfolio, "DailyEod");
    expect(targets.map((t) => t.asset.id)).toEqual(["AAPL.US", "VWCE.XETRA"]);
  });

  it("extracts deduplicated FxRate targets only when holding quote currency differs from base currency", () => {
    const targets = portfolioTargetsForDataset(eurPortfolio, "FxRate");
    expect(targets.map((t) => `${t.pair.baseCurrency.iso}-${t.pair.quoteCurrency.iso}`)).toEqual([
      "USD-EUR",
      "GBP-EUR",
    ]);
  });

  it("deduplicates targets across multiple portfolios", () => {
    const eodTargets = portfoliosTargetsForDataset([eurPortfolio, usdPortfolio], "DailyEod");
    expect(eodTargets.map((t) => t.asset.id)).toEqual(["AAPL.US", "VWCE.XETRA"]);

    const fxTargets = portfoliosTargetsForDataset([eurPortfolio, usdPortfolio], "FxRate");
    expect(fxTargets.map((t) => `${t.pair.baseCurrency.iso}-${t.pair.quoteCurrency.iso}`)).toEqual([
      "USD-EUR",
      "GBP-EUR",
      "EUR-USD",
    ]);
  });
});
