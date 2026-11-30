import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { AssetId, currencyFromCode, DailyEodTarget, IsoDate, SecurityAsset } from "@quarry/domain";
import { Console, Effect, Layer, Path, Schema } from "effect";
import { Argument, Command, Flag } from "effect/cli";
import { FetchHttpClient } from "effect/http";
import { RateLimiter } from "effect/persistence";
import { EodhdClient } from "#/providers/eodhd/client.ts";
import { EodhdIngester } from "#/providers/eodhd/ingestion.ts";
import { makeFsObjectStoreLayer } from "#/storage.ts";

const makeTargetFromSymbol = (symbol: string): DailyEodTarget =>
  DailyEodTarget.make({
    asset: SecurityAsset.make({
      id: Schema.decodeUnknownSync(AssetId)(symbol),
      name: symbol,
      quoteCurrency: currencyFromCode("USD"),
      kind: "equity",
      status: "active",
    }),
  });

const eodCommand = Command.make(
  "eod",
  {
    symbols: Argument.String("symbols").pipe(
      Argument.withDescription("One or more EODHD symbols (e.g. AAPL.US TSLA.US)"),
      Argument.withSchema(Schema.NonEmptyString),
      Argument.atLeast(1),
    ),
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
  },
  Effect.fn(function* ({ symbols, from, to, out, concurrency }) {
    const path = yield* Path.Path;
    const targets = symbols.map(makeTargetFromSymbol);

    const rateLimiterLayer = RateLimiter.layer.pipe(Layer.provide(RateLimiter.layerStoreMemory));
    const clientLayer = EodhdClient.layer.pipe(
      Layer.provide(Layer.mergeAll(FetchHttpClient.layer, rateLimiterLayer)),
    );
    const ingesterLayer = EodhdIngester.layer.pipe(
      Layer.provide(Layer.mergeAll(clientLayer, makeFsObjectStoreLayer(out))),
    );

    const summary = yield* Effect.gen(function* () {
      const ingester = yield* EodhdIngester;
      return yield* ingester.ingestEod({ targets, from, to, concurrency });
    }).pipe(Effect.provide(ingesterLayer));

    const resolvedOut = path.resolve(out);
    yield* Console.log(
      `Done: ${summary.succeeded.length} succeeded, ${summary.failed.length} failed`,
    );

    for (const item of summary.succeeded) {
      yield* Console.log(
        `  [OK] ${item.target.asset.id} (${item.rowCount} bars) -> ${path.join(resolvedOut, item.key)}`,
      );
    }

    for (const item of summary.failed) {
      yield* Console.log(`  [FAIL] ${item.target.asset.id}: ${item.error._tag}`);
    }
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

const rootCommand = Command.make("eodhd").pipe(
  Command.withDescription("CLI for running EODHD ingestion locally"),
  Command.withSubcommands([eodCommand]),
);

rootCommand.pipe(
  Command.run({ version: "0.1.0" }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
