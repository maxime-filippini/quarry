import { Schema } from "effect";
import { Currency } from "#/currency.ts";
import { CashAsset, SecurityAsset } from "#/asset.ts";
import { IsoDate } from "#/date.ts";

export const UnitQuantity = Schema.BigInt;
export const MonetaryAmount = Schema.Finite;

export const SecurityHolding = Schema.TaggedStruct("SecurityHolding", {
  asset: SecurityAsset,
  quantity: UnitQuantity,
});

export const CashHolding = Schema.TaggedStruct("CashHolding", {
  asset: CashAsset,
  quantity: MonetaryAmount,
});

export const AssetHolding = Schema.Union([SecurityHolding, CashHolding]).pipe(
  Schema.toTaggedUnion("_tag"),
);
export type AssetHolding = typeof AssetHolding.Type;

export const HoldingSnapshot = Schema.Struct({
  date: IsoDate,
  holdings: Schema.Array(AssetHolding).check(
    Schema.makeFilter((items) => new Set(items.map((h) => h.asset.id)).size === items.length, {
      message: "Duplicate asset in holding snapshot",
    }),
  ),
});
export type HoldingSnapshot = typeof HoldingSnapshot.Type;

export const PortfolioStatus = Schema.Literals(["active", "inactive"]);
export type PortfolioStatus = typeof PortfolioStatus.Type;

export const PortfolioId = Schema.NonEmptyString.pipe(Schema.brand("PortfolioId"));
export type PortfolioId = typeof PortfolioId.Type;

export const Portfolio = Schema.Struct({
  id: PortfolioId,
  name: Schema.NonEmptyString,
  baseCurrency: Currency,
  snapshots: Schema.Array(HoldingSnapshot).check(
    Schema.makeFilter((items) => new Set(items.map((s) => s.date)).size === items.length, {
      message: "Duplicate snapshot date in portfolio",
    }),
  ),
  status: PortfolioStatus,
  createdAt: IsoDate,
});
export type Portfolio = typeof Portfolio.Type;
