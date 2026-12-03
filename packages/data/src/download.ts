import {
  type AssetId,
  eodPricesDatasetDefinition,
  type FxPair,
  fxRateDatasetDefinition,
  type MarketDatasetParams,
  type MarketDatasetRequest,
  validateDatasetForAsset,
} from "@quarry/domain";
import { Effect, Match } from "effect";
import { AssetRepository } from "#/assets.ts";
import { DatasetRouter, resolveFxProvider } from "#/routing.ts";
import { DatasetWriter } from "#/writer.ts";
import { Fetcher } from "#/providers/fetcher.ts";
import { ProviderSymbolRepository, resolveFxProviderTarget } from "#/symbols.ts";

export type DownloadDatasetParams = {
  readonly assetId: AssetId;
  readonly request: MarketDatasetRequest;
};

export const downloadDataset = Effect.fn("downloadDataset")(function* (
  params: DownloadDatasetParams,
) {
  const assetRepository = yield* AssetRepository;
  const providerSymbolRepository = yield* ProviderSymbolRepository;
  const datasetRouter = yield* DatasetRouter;
  const writer = yield* DatasetWriter;
  const fetcher = yield* Fetcher;

  // We write the happy path. Errors are handled in other places.
  const asset = yield* assetRepository.getById(params.assetId);

  // The key is the provider-agnostic identfier for a dataset/target pair. It
  // is built from the dataset object. We build it inside a match call because
  // we need a type that is narrowed down to a single kind of subjects.
  const key = yield* Match.value(params.request).pipe(
    Match.discriminatorsExhaustive("datasetId")({
      eod_prices: () =>
        validateDatasetForAsset(asset, eodPricesDatasetDefinition).pipe(
          Effect.map(eodPricesDatasetDefinition.key),
        ),
      fx_rate: () =>
        validateDatasetForAsset(asset, fxRateDatasetDefinition).pipe(
          Effect.map(fxRateDatasetDefinition.key),
        ),
    }),
  );

  const providerId = yield* datasetRouter.resolve(asset, params.request.datasetId);
  const providerTarget = yield* providerSymbolRepository.getSymbol(asset.id, providerId);

  const payload = yield* fetcher.fetch({
    target: providerTarget,
    request: params.request,
  });

  return yield* writer.write({
    key,
    providerId,
    payload,
  });
});

export type DownloadFxRateParams = {
  readonly pair: FxPair;
  readonly params: MarketDatasetParams<"fx_rate">;
};

export const downloadFxRate = Effect.fn("downloadFxRate")(function* (input: DownloadFxRateParams) {
  const writer = yield* DatasetWriter;
  const fetcher = yield* Fetcher;

  const providerId = resolveFxProvider(input.pair);
  const target = resolveFxProviderTarget(input.pair, providerId);
  const key = fxRateDatasetDefinition.key(input.pair);

  const payload = yield* fetcher.fetch({
    target,
    request: { datasetId: "fx_rate", params: input.params },
  });

  return yield* writer.write({
    key,
    providerId,
    payload,
  });
});
