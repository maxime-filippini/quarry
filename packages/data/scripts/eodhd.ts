import { NodeRuntime, NodeServices } from "@effect/platform-node";
import {
  AssetId,
  currencyFromCode,
  FxPairFromString,
  IsoDate,
  type MarketDatasetSubject,
  SecurityAsset,
} from "@quarry/domain";
import { Console, Effect, Layer, Path, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { FetchHttpClient } from "effect/http";
import { RateLimiter } from "effect/persistence";
import { EodPricesIngester, FxRateIngester, type IngestSummary } from "#/ingestion.ts";
import { EodhdClient } from "#/providers/eodhd/client.ts";
import {
  eodhdEodPricesIngesterLayer,
  eodhdFxRateIngesterLayer,
} from "#/providers/eodhd/ingestion.ts";
import { makeFsObjectStoreLayer } from "#/storage.ts";

const makeSecurityFromSymbol = (symbol: string): SecurityAsset =>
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

const makeEodhdDepsLayer = (out: string) => {
  const rateLimiterLayer = RateLimiter.layer.pipe(Layer.provide(RateLimiter.layerStoreMemory));
  const clientLayer = EodhdClient.layer.pipe(
    Layer.provide(Layer.mergeAll(FetchHttpClient.layer, rateLimiterLayer)),
  );
  return Layer.mergeAll(clientLayer, makeFsObjectStoreLayer(out));
};

const printSummary = <Subject extends MarketDatasetSubject>(
  summary: IngestSummary<Subject>,
  formatSubject: (subject: Subject) => string,
  out: string,
) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const resolvedOut = path.resolve(out);
    yield* Console.log(
      `Done: ${summary.succeeded.length} succeeded, ${summary.failed.length} failed`,
    );

    for (const item of summary.succeeded) {
      yield* Console.log(
        `  [OK] ${formatSubject(item.subject)} (${item.rowCount} bars) -> ${path.join(resolvedOut, item.key)}`,
      );
    }

    for (const item of summary.failed) {
      yield* Console.log(`  [FAIL] ${formatSubject(item.subject)}: ${item.error._tag}`);
    }
  });

const eodCommand = Command.make(
  "eod",
  {
    symbols: Argument.String("symbols").pipe(
      Argument.withDescription("One or more EODHD symbols (e.g. AAPL.US TSLA.US)"),
      Argument.withSchema(Schema.NonEmptyString),
      Argument.atLeast(1),
    ),
    ...sharedFlags,
  },
  Effect.fn(function* ({ symbols, from, to, out, concurrency }) {
    const subjects = symbols.map(makeSecurityFromSymbol);
    const layer = eodhdEodPricesIngesterLayer.pipe(Layer.provide(makeEodhdDepsLayer(out)));

    const summary = yield* Effect.gen(function* () {
      const ingester = yield* EodPricesIngester;
      return yield* ingester.ingest({ subjects, from, to, concurrency });
    }).pipe(Effect.provide(layer));

    yield* printSummary(summary, (asset) => asset.id, out);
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
    const layer = eodhdFxRateIngesterLayer.pipe(Layer.provide(makeEodhdDepsLayer(out)));

    const summary = yield* Effect.gen(function* () {
      const ingester = yield* FxRateIngester;
      return yield* ingester.ingest({ subjects: pairs, from, to, concurrency });
    }).pipe(Effect.provide(layer));

    yield* printSummary(summary, Schema.encodeSync(FxPairFromString), out);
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
  Command.withDescription("CLI for running EODHD ingestion locally"),
  Command.withSubcommands([eodCommand, fxCommand]),
);

rootCommand.pipe(
  Command.run({ version: "0.1.0" }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
