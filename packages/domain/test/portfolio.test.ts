import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { AssetId, CashAsset, SecurityAsset } from "#/asset.ts";
import { currencyFromCode } from "#/currency.ts";
import { IsoDate } from "#/date.ts";
import {
  CashHolding,
  HoldingSnapshot,
  Portfolio,
  PortfolioId,
  SecurityHolding,
} from "#/portfolio.ts";

const decodeDate = Schema.decodeUnknownSync(IsoDate);
const decodeAssetId = Schema.decodeUnknownSync(AssetId);
const decodePortfolioId = Schema.decodeUnknownSync(PortfolioId);
const decodeSnapshot = Schema.decodeUnknownSync(HoldingSnapshot);
const decodePortfolio = Schema.decodeUnknownSync(Portfolio);

const aapl = SecurityAsset.make({
  id: decodeAssetId("AAPL.US"),
  name: "Apple",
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

describe("HoldingSnapshot", () => {
  it("accepts distinct assets within a snapshot", () => {
    const snapshot = decodeSnapshot({
      date: decodeDate("2026-01-02"),
      holdings: [
        SecurityHolding.make({ asset: aapl, quantity: 10n }),
        CashHolding.make({ asset: usdCash, quantity: 500 }),
      ],
    });

    expect(snapshot.holdings).toHaveLength(2);
  });

  it("rejects duplicate asset IDs within the same snapshot", () => {
    expect(() =>
      decodeSnapshot({
        date: decodeDate("2026-01-02"),
        holdings: [
          SecurityHolding.make({ asset: aapl, quantity: 10n }),
          SecurityHolding.make({ asset: aapl, quantity: 5n }),
        ],
      }),
    ).toThrow(/Duplicate asset in holding snapshot/);
  });
});

describe("Portfolio", () => {
  it("accepts snapshots with distinct dates", () => {
    const portfolio = decodePortfolio({
      id: decodePortfolioId("p-1"),
      name: "Core",
      baseCurrency: currencyFromCode("EUR"),
      snapshots: [
        { date: decodeDate("2026-01-02"), holdings: [] },
        { date: decodeDate("2026-01-03"), holdings: [] },
      ],
      status: "active",
      createdAt: decodeDate("2026-01-01"),
    });

    expect(portfolio.snapshots).toHaveLength(2);
  });

  it("rejects duplicate snapshot dates", () => {
    expect(() =>
      decodePortfolio({
        id: decodePortfolioId("p-1"),
        name: "Core",
        baseCurrency: currencyFromCode("EUR"),
        snapshots: [
          { date: decodeDate("2026-01-02"), holdings: [] },
          { date: decodeDate("2026-01-02"), holdings: [] },
        ],
        status: "active",
        createdAt: decodeDate("2026-01-01"),
      }),
    ).toThrow(/Duplicate snapshot date in portfolio/);
  });
});
