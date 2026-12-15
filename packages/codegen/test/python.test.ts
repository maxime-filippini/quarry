/**
 * Runs the Python checks in `test/python` against the committed generated
 * package. Skipped when uv is not installed.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vite-plus/test";
import { TARGET_PYTHON } from "#/pydantic.ts";

const hasUv = spawnSync("uvx", ["--version"]).status === 0;
const testDir = join(dirname(fileURLToPath(import.meta.url)), "python");

describe.skipIf(!hasUv)("generated Python package", () => {
  it("passes the pytest suite", { timeout: 120_000 }, () => {
    const run = () =>
      execFileSync(
        "uvx",
        [
          "--python",
          TARGET_PYTHON,
          "--with",
          "pydantic>=2.14",
          "--with",
          "polars>=2.2",
          "pytest",
          testDir,
          "-q",
          "-p",
          "no:cacheprovider",
        ],
        { encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } },
      );
    expect(run()).toMatch(/passed/);
  });
});
