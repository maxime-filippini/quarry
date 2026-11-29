import { Schema } from "effect";
import { Currency } from "#/currency.ts";

export const AssetId = Schema.NonEmptyString.pipe(Schema.brand("AssetId"));
export type AssetId = typeof AssetId.Type;

export const AssetStatus = Schema.Literals(["active", "inactive", "delisted"]);
export type AssetStatus = typeof AssetStatus.Type;

const BaseAssetFields = {
  id: AssetId,
  name: Schema.NonEmptyString,
  quoteCurrency: Currency,
};

export const SecurityAsset = Schema.Struct({
  ...BaseAssetFields,
  kind: Schema.Literals(["equity", "etf"]),
  status: AssetStatus,
});
export type SecurityAsset = typeof SecurityAsset.Type;

export const CashAsset = Schema.Struct({
  ...BaseAssetFields,
  kind: Schema.Literal("cash"),
});
export type CashAsset = typeof CashAsset.Type;

export const Asset = Schema.Union([CashAsset, SecurityAsset]);
export type Asset = typeof Asset.Type;

export type AssetKind = Asset["kind"];
