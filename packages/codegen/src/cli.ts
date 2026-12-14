/**
 * Entry point for `vp run codegen` and `vp run codegen:check`.
 *
 *   vpx packages/codegen/src/cli.ts           write the generated files
 *   vpx packages/codegen/src/cli.ts --check   fail if the committed files are stale
 */
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { type GeneratedFiles, generateFiles, OUTPUT_DIR } from "#/generate.ts";
import { contracts } from "#/registry.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const outputDir = join(repoRoot, OUTPUT_DIR);

const listFiles = async (dir: string): Promise<ReadonlyArray<string>> => {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    },
  );
  return entries
    .filter((entry) => entry.isFile() && !entry.parentPath.includes("__pycache__"))
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort();
};

const write = async (files: GeneratedFiles) => {
  // Start from an empty directory so files of removed contracts disappear.
  await rm(outputDir, { recursive: true, force: true });
  for (const [path, content] of files) {
    const target = join(outputDir, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content);
  }
  console.log(`codegen: wrote ${files.size} files to ${OUTPUT_DIR}`);
};

const check = async (files: GeneratedFiles) => {
  const committed = await listFiles(outputDir);
  const problems: Array<string> = [];
  for (const [path, content] of files) {
    const current = await readFile(join(outputDir, path), "utf8").catch(() => undefined);
    if (current === undefined) problems.push(`missing:  ${path}`);
    else if (current !== content) problems.push(`stale:    ${path}`);
  }
  for (const path of committed) {
    if (!files.has(path)) problems.push(`unknown:  ${path}`);
  }
  if (problems.length > 0) {
    console.error(
      [
        `codegen:check failed: ${OUTPUT_DIR} is out of date with the Effect schemas.`,
        ...problems.map((problem) => `  ${problem}`),
        "Run `vp run codegen` and commit the result.",
      ].join("\n"),
    );
    process.exitCode = 1;
    return;
  }
  console.log(`codegen:check: ${files.size} generated files are up to date.`);
};

const files = await generateFiles(contracts);
await (process.argv.includes("--check") ? check(files) : write(files));
