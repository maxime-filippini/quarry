import { EodPrice } from "@quarry/domain";
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { DefinitionConflictError, mergeDefinitions, toContractDocument } from "#/json_schema.ts";
import { toPolarsColumns } from "#/polars.ts";
import { VarScope } from "#/provisional.ts";

const document = (name: string, schema: Schema.Top) =>
  Effect.runSync(toContractDocument({ name, schema, targets: [] }, "c"));

describe("toContractDocument", () => {
  it("puts the root under $defs and points $ref at it", () => {
    const eodPrice = document("EodPrice", EodPrice);
    expect(eodPrice.$ref).toBe("#/$defs/EodPrice");
    expect(eodPrice.$defs.EodPrice).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["date", "open", "high", "low", "close", "adjustedClose", "volume"],
    });
  });

  it("exports IsoDate as a date-formatted string", () => {
    const eodPrice = document("EodPrice", EodPrice);
    const properties = eodPrice.$defs.EodPrice.properties as Record<string, unknown>;
    expect(properties.date).toEqual({
      type: "string",
      pattern: "^\\d{4}-\\d{2}-\\d{2}$",
      format: "date",
    });
  });

  it("maps EodPrice to the expected polars columns", () => {
    const eodPrice = document("EodPrice", EodPrice);
    expect(Effect.runSync(toPolarsColumns({ $ref: eodPrice.$ref }, eodPrice.$defs))).toEqual([
      { name: "date", dtype: "pl.Date", nullable: false },
      { name: "open", dtype: "pl.Float64", nullable: true },
      { name: "high", dtype: "pl.Float64", nullable: true },
      { name: "low", dtype: "pl.Float64", nullable: true },
      { name: "close", dtype: "pl.Float64", nullable: false },
      { name: "adjustedClose", dtype: "pl.Float64", nullable: true },
      { name: "volume", dtype: "pl.Float64", nullable: true },
    ]);
  });

  it("names the VarModel union members as definitions", () => {
    const varScope = document("VarScope", VarScope);
    expect(Object.keys(varScope.$defs).sort()).toEqual([
      "EwmaVol",
      "GaussianVarModel",
      "HistoricalVarModel",
      "TrailingWindow",
      "VarModel",
      "VarScope",
    ]);
  });
});

describe("mergeDefinitions", () => {
  it("keeps a shared definition once", () => {
    const merged = Effect.runSync(
      mergeDefinitions([document("A", VarScope), document("B", VarScope)]),
    );
    expect(Object.keys(merged)).toContain("VarModel");
  });

  it("rejects one name used for two different schemas", () => {
    const a = document("Thing", Schema.Struct({ a: Schema.String }));
    const b = document("Thing", Schema.Struct({ b: Schema.String }));
    const error = Effect.runSync(Effect.flip(mergeDefinitions([a, b])));
    expect(error).toBeInstanceOf(DefinitionConflictError);
    expect(error.message).toMatch(/Definition "Thing" differs/);
  });
});
