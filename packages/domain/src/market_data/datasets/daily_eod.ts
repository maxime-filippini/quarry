import { Schema } from "effect";
import { areDatesUnique, IsoDate } from "#/date.ts";
import { SecurityAsset } from "#/asset.ts";
import { DataProviderId } from "#/data_provider.ts";
import { NonNegativeFinite, PositiveFinite } from "#/numbers.ts";

const TAG = "DailyEod";

export const DailyEod = Schema.Struct({
  date: IsoDate,
  open: Schema.optional(PositiveFinite),
  high: Schema.optional(PositiveFinite),
  low: Schema.optional(PositiveFinite),
  close: PositiveFinite,
  adjustedClose: Schema.optional(PositiveFinite),
  volume: Schema.optional(NonNegativeFinite),
});
export type DailyEod = typeof DailyEod.Type;

export const DailyEodDataset = Schema.TaggedStruct(TAG, {
  asset: SecurityAsset,
  providerId: DataProviderId,
  observations: Schema.Array(DailyEod).check(
    Schema.makeFilter(areDatesUnique, { message: "Duplicate date in EOD price series" }),
  ),
});

export const DailyEodTarget = Schema.TaggedStruct(TAG, {
  asset: SecurityAsset,
});
export type DailyEodTarget = typeof DailyEodTarget.Type;
