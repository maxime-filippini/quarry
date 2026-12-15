/**
 * Entry point for `vp run codegen` and `vp run codegen:check`.
 *
 *   vpx packages/codegen/src/cli.ts write   write the generated files
 *   vpx packages/codegen/src/cli.ts check   fail if the committed files are stale
 */
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, Data, Effect, FileSystem, Path } from "effect";
import { CliError, Command } from "effect/cli";
import { type GeneratedFiles, generateFiles, OUTPUT_DIR } from "#/generate.ts";
import { contracts } from "#/registry.ts";

// Errors ----------------------------------------------------------------------
// `CliError.userMessage` is what `Command.run` prints for a failed handler,
// instead of a stack trace. The process then exits with code 1.

class GenerateError extends Data.TaggedError("GenerateError")<{
  readonly cause: { readonly message: string };
}> {
  override get [CliError.userMessage]() {
    return `codegen failed: ${this.cause.message}`;
  }
}

class OutOfDateError extends Data.TaggedError("OutOfDateError")<{
  readonly problems: ReadonlyArray<string>;
}> {
  override get [CliError.userMessage]() {
    return [
      `codegen:check failed: ${OUTPUT_DIR} is out of date with the Effect schemas.`,
      ...this.problems.map((problem) => `  ${problem}`),
      "Run `vp run codegen` and commit the result.",
    ].join("\n");
  }
}

// Helpers ---------------------------------------------------------------------

const outputDirectory = Effect.gen(function* () {
  const path = yield* Path.Path;
  const here = yield* path.fromFileUrl(new URL(import.meta.url));
  return path.join(path.dirname(here), "../../..", OUTPUT_DIR);
});

const generate = generateFiles(contracts).pipe(
  Effect.mapError((cause) => new GenerateError({ cause })),
);

/** Files under `dir`, relative to it and sorted; empty if `dir` is missing. */
const listFiles = Effect.fn("listFiles")(function* (dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  if (!(yield* fs.exists(dir))) return [];

  const entries = yield* fs.readDirectory(dir, { recursive: true });
  const files = yield* Effect.filter(
    entries.filter((entry) => !entry.split(path.sep).includes("__pycache__")),
    (entry) => fs.stat(path.join(dir, entry)).pipe(Effect.map((info) => info.type === "File")),
  );
  return files.sort();
});

// Commands --------------------------------------------------------------------

const write = Effect.fn("write")(function* (dir: string, files: GeneratedFiles) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  // Start from an empty directory so files of removed contracts disappear.
  yield* fs.remove(dir, { recursive: true, force: true });
  for (const [file, content] of files) {
    const target = path.join(dir, file);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.writeFileString(target, content);
  }
  yield* Console.log(`codegen: wrote ${files.size} files to ${OUTPUT_DIR}`);
});

const check = Effect.fn("check")(function* (dir: string, files: GeneratedFiles) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const problems: Array<string> = [];
  for (const [file, content] of files) {
    const current = yield* fs.readFileString(path.join(dir, file)).pipe(Effect.option);
    if (current._tag === "None") problems.push(`missing:  ${file}`);
    else if (current.value !== content) problems.push(`stale:    ${file}`);
  }
  for (const file of yield* listFiles(dir)) {
    if (!files.has(file)) problems.push(`unknown:  ${file}`);
  }

  if (problems.length > 0) {
    return yield* new OutOfDateError({ problems });
  }
  yield* Console.log(`codegen:check: ${files.size} generated files are up to date.`);
});

const writeCommand = Command.make("write", {}, () =>
  Effect.gen(function* () {
    yield* write(yield* outputDirectory, yield* generate);
  }),
).pipe(Command.withDescription(`Write the generated Python contracts to ${OUTPUT_DIR}`));

const checkCommand = Command.make("check", {}, () =>
  Effect.gen(function* () {
    yield* check(yield* outputDirectory, yield* generate);
  }),
).pipe(
  Command.withDescription("Fail if the committed generated files differ from the Effect schemas"),
);

const rootCommand = Command.make("codegen").pipe(
  Command.withDescription(
    "Generate Python contracts (pydantic, polars) from Quarry's Effect schemas",
  ),
  Command.withSubcommands([writeCommand, checkCommand]),
);

rootCommand.pipe(
  Command.run({ version: "0.0.1" }),
  Effect.provide(NodeServices.layer),
  NodeRuntime.runMain,
);
