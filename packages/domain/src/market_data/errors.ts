import { Data } from "effect";

export class InvalidDatasetForAssetError extends Data.TaggedError("InvalidDatasetForAssetError")<{
  readonly assetId: string;
  readonly assetKind: string;
  readonly datasetId: string;
  readonly reason: string;
}> {}
