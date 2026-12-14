import { EodPrice } from "@quarry/domain";
import { Schema } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { mergeDefinitions, toContractDocument } from "#/json_schema.ts";
import { toPolarsColumns } from "#/polars.ts";
import { VarScope } from "#/provisional.ts";

describe("toContractDocument", () => {
  it("puts the root under $defs and points $ref at it", () => {
    const document = toContractDocument({ name: "EodPrice", schema: EodPrice, targets: [] }, "c");
    expect(document.$ref).toBe("#/$defs/EodPrice");
    expect(document.$defs.EodPrice).toMatchObject({
      type: "object",
      additionalProperties: false,
      required: ["date", "open", "high", "low", "close", "adjustedClose", "volume"],
    });
  });

  it("exports IsoDate as a date-formatted string", () => {
    const document = toContractDocument({ name: "EodPrice", schema: EodPrice, targets: [] }, "c");
    const properties = document.$defs.EodPrice.properties as Record<string, unknown>;
    expect(properties.date).toEqual({
      type: "string",
      pattern: "^\\d{4}-\\d{2}-\\d{2}$",
      format: "date",
    });
  });

  it("maps EodPrice to the expected polars columns", () => {
    const document = toContractDocument({ name: "EodPrice", schema: EodPrice, targets: [] }, "c");
    expect(toPolarsColumns({ $ref: document.$ref }, document.$defs)).toEqual([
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
    const document = toContractDocument({ name: "VarScope", schema: VarScope, targets: [] }, "c");
    expect(Object.keys(document.$defs).sort()).toEqual([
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
  const doc = (name: string, schema: Schema.Top) =>
    toContractDocument({ name, schema, targets: [] }, "c");

  it("keeps a shared definition once", () => {
    const merged = mergeDefinitions([doc("A", VarScope), doc("B", VarScope)]);
    expect(Object.keys(merged)).toContain("VarModel");
  });

  it("rejects one name used for two different schemas", () => {
    const a = doc("Thing", Schema.Struct({ a: Schema.String }));
    const b = doc("Thing", Schema.Struct({ b: Schema.String }));
    expect(() => mergeDefinitions([a, b])).toThrow(/Definition "Thing" differs/);
  });
});
