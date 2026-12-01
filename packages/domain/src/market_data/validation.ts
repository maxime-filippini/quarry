import { Effect, Schema } from "effect";
import type { Asset } from "#/asset.ts";
import type { MarketDatasetDefinition } from "#/market_data/dataset.ts";
import { InvalidDatasetForAssetError } from "#/market_data/errors.ts";

export const validateDatasetForAsset = <
  Id extends string,
  SubjectSchema extends Schema.Top,
  DatasetSchema extends Schema.Top,
  ParamsSchema extends Schema.Top,
>(
  asset: Asset,
  datasetDef: MarketDatasetDefinition<Id, SubjectSchema, DatasetSchema, ParamsSchema>,
) => {
  if (Schema.is(datasetDef.subject)(asset)) {
    return Effect.succeed(asset);
  }

  return Effect.fail(
    new InvalidDatasetForAssetError({
      assetId: asset.id,
      assetKind: asset.kind,
      datasetId: datasetDef.id,
      reason: `Asset of kind "${asset.kind}" is not valid for dataset "${datasetDef.id}"`,
    }),
  );
};
