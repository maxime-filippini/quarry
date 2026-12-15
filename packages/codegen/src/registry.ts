/**
 * The registry: every contract Quarry generates Python code for.
 *
 * Add an entry here to generate it. `name` becomes the JSON Schema file name,
 * the pydantic class name and the prefix of the polars constants.
 */
import { EodPrice } from "@quarry/domain";
import type { Schema } from "effect";
import { ReturnsJob, VarScope } from "#/provisional.ts";

export type Target = "pydantic" | "polars";

export interface Contract {
  /** PascalCase name used for the generated Python symbols. */
  readonly name: string;
  readonly schema: Schema.Top;
  readonly targets: ReadonlyArray<Target>;
}

export const contracts: ReadonlyArray<Contract> = [
  // Dataset row, read and written as Parquet by the container.
  { name: "EodPrice", schema: EodPrice, targets: ["pydantic", "polars"] },
  // Job specs, sent by the Worker as JSON.
  { name: "ReturnsJob", schema: ReturnsJob, targets: ["pydantic"] },
  { name: "VarScope", schema: VarScope, targets: ["pydantic"] },
];
