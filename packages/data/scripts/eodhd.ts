import { NodeRuntime, NodeServices } from "@effect/platform-node";
import {
  type Asset,
  AssetId,
  currencyFromCode,
  FxPairFromString,
  fxRateDatasetDefinition,
  IsoDate,
  SecurityAsset,
} from "@quarry/domain";
import { Console, Effect, Layer, Path, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { FetchHttpClient } from "effect/http";
import { RateLimiter } from "effect/persistence";
import { makeInMemoryAssetRepositoryLayer } from "#/assets.ts";
import { downloadDataset } from "#/download.ts";
import { EodhdClient } from "#/providers/eodhd/client.ts";
import { EodhdSymbol, fxPairToEodhdSymbol } from "#/providers/eodhd/schemas.ts";
import { Fetcher } from "#/providers/fetcher.ts";
import { makeInMemoryRouter } from "#/routing.ts";
import { makeFsObjectStoreLayer } from "#/storage.ts";
import { makeInMemoryProviderSymbolRepositoryLayer, type SymbolMappingEntry } from "#/symbols.ts";
import { DatasetWriter } from "#/writer.ts";

const makeSecurityFromSymbol = (symbol: EodhdSymbol): SecurityAsset =>
  SecurityAsset.make({
    id: Schema.decodeUnknownSync(AssetId)(symbol),
    name: symbol,
    quoteCurrency: currencyFromCode("USD"),
    kind: "equity",
    status: "active",
  });

const sharedFlags = {
  from: Flag.String("from").pipe(
    Flag.withAlias("f"),
    Flag.withDescription("Start date (YYYY-MM-DD)"),
    Flag.withSchema(IsoDate),
  ),
  to: Flag.String("to").pipe(
    Flag.withAlias("t"),
    Flag.withDescription("End date (YYYY-MM-DD)"),
    Flag.withSchema(IsoDate),
  ),
  out: Flag.String("out").pipe(
    Flag.withAlias("o"),
    Flag.withDescription("Local output directory for stored raw files"),
    Flag.withDefault("./data.local"),
  ),
  concurrency: Flag.Int("concurrency").pipe(
    Flag.withAlias("c"),
    Flag.withDescription("Max concurrent EODHD requests"),
    Flag.withDefault(10),
  ),
};

const makeCoreLayer = (out: string) => {
  const rateLimiterLayer = RateLimiter.layer.pipe(Layer.provide(RateLimiter.layerStoreMemory));
  const clientLayer = EodhdClient.layer.pipe(
    Layer.provide(Layer.mergeAll(FetchHttpClient.layer, rateLimiterLayer)),
  );
  const fetcherLayer = Fetcher.layer.pipe(Layer.provide(clientLayer));
  const writerLayer = DatasetWriter.layer.pipe(Layer.provide(makeFsObjectStoreLayer(out)));

  return Layer.mergeAll(fetcherLayer, writerLayer);
};

type CliResult =
  | {
      readonly _tag: "Succeeded";
      readonly label: string;
      readonly key: string;
      readonly rowCount: number;
    }
  | { readonly _tag: "Failed"; readonly label: string; readonly reason: string };

const printSummary = (results: ReadonlyArray<CliResult>, out: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const resolvedOut = path.resolve(out);
    const succeeded = results.filter((r) => r._tag === "Succeeded");
    const failed = results.filter((r) => r._tag === "Failed");

    yield* Console.log(`Done: ${succeeded.length} succeeded, ${failed.length} failed`);

    for (const item of succeeded) {
      yield* Console.log(
        `  [OK] ${item.label} (${item.rowCount} bars) -> ${path.join(resolvedOut, item.key)}`,
      );
    }

    for (const item of failed) {
      yield* Console.log(`  [FAIL] ${item.label}: ${item.reason}`);
    }
  });

const eodCommand = Command.make(
  "eod",
  {
    symbols: Argument.String("symbols").pipe(
      Argument.withDescription("One or more EODHD symbols (e.g. AAPL.US TSLA.US)"),
      Argument.withSchema(EodhdSymbol),
      Argument.atLeast(1),
    ),
    ...sharedFlags,
  },
  Effect.fn(function* ({ symbols, from, to, out, concurrency }) {
    const assets = symbols.map(makeSecurityFromSymbol);
    const assetMap = new Map<AssetId, Asset>(assets.map((asset) => [asset.id, asset]));
    const symbolEntries: ReadonlyArray<SymbolMappingEntry> = symbols.map((symbol, index) => ({
      assetId: assets[index]!.id,
      target: { providerId: "eodhd", symbol },
    }));

    const layer = Layer.mergeAll(
      makeCoreLayer(out),
      makeInMemoryAssetRepositoryLayer(assetMap),
      makeInMemoryRouter({ defaultProviders: { eod_prices: "eodhd" } }),
      makeInMemoryProviderSymbolRepositoryLayer(symbolEntries),
    );

    const results = yield* Effect.forEach(
      assets,
      (asset) =>
        downloadDataset({
          assetId: asset.id,
          request: { datasetId: "eod_prices", params: { from, to } },
        }).pipe(
          Effect.map((output): CliResult => ({
            _tag: "Succeeded",
            label: asset.id,
            key: output.key,
            rowCount: output.rowCount,
          })),
          Effect.catch((error): Effect.Effect<CliResult> =>
            Effect.succeed({ _tag: "Failed", label: asset.id, reason: error._tag }),
          ),
        ),
      { concurrency },
    ).pipe(Effect.provide(layer));

    yield* printSummary(results, out);
  }),
).pipe(
  Command.withDescription("Fetch historical EOD prices from EODHD and write them to local disk"),
  Command.withExamples([
    {
      command: "eodhd eod AAPL.US TSLA.US --from 2026-01-02 --to 2026-01-09",
      description: "Fetch AAPL.US and TSLA.US into ./data.local",
    },
  ]),
);

const fxCommand = Command.make(
  "fx",
  {
    pairs: Argument.String("pairs").pipe(
      Argument.withDescription("One or more FX pairs in BASE-QUOTE format (e.g. EUR-USD GBP-EUR)"),
      Argument.withSchema(FxPairFromString),
      Argument.atLeast(1),
    ),
    ...sharedFlags,
  },
  Effect.fn(function* ({ pairs, from, to, out, concurrency }) {
    const layer = makeCoreLayer(out);

    const results = yield* Effect.forEach(
      pairs,
      (pair) => {
        const label = Schema.encodeSync(FxPairFromString)(pair);
        return Effect.gen(function* () {
          const fetcher = yield* Fetcher;
          const writer = yield* DatasetWriter;
          const payload = yield* fetcher.fetch({
            target: { providerId: "eodhd", symbol: fxPairToEodhdSymbol(pair) },
            request: { datasetId: "fx_rate", params: { from, to } },
          });
          const output = yield* writer.write({
            key: fxRateDatasetDefinition.key(pair),
            providerId: "eodhd",
            payload,
          });
          return {
            _tag: "Succeeded" as const,
            label,
            key: output.key,
            rowCount: output.rowCount,
          };
        }).pipe(
          Effect.catch((error): Effect.Effect<CliResult> =>
            Effect.succeed({ _tag: "Failed", label, reason: error._tag }),
          ),
        );
      },
      { concurrency },
    ).pipe(Effect.provide(layer));

    yield* printSummary(results, out);
  }),
).pipe(
  Command.withDescription("Fetch historical EOD FX rates from EODHD and write them to local disk"),
  Command.withExamples([
    {
      command: "eodhd fx EUR-USD GBP-EUR --from 2026-01-02 --to 2026-01-09",
      description: "Fetch EUR-USD and GBP-EUR FX rates into ./data.local",
    },
  ]),
);

const rootCommand = Command.make("eodhd").pipe(
  Command.withDescription("CLI for running EODHD downloads locally"),
  Command.withSubcommands([eodCommand, fxCommand]),
);

rootCommand.pipe(
  Command.run({ version: "0.1.0" }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
