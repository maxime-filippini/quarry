import { Effect } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  PolarsMappingError,
  renderPolarsSchema,
  toConstantCase,
  toPolarsColumns,
  toPolarsDtype,
} from "#/polars.ts";

const dtype = (schema: Record<string, unknown>, definitions = {}) =>
  Effect.runSync(toPolarsDtype(schema, definitions));

const dtypeError = (schema: Record<string, unknown>) =>
  Effect.runSync(Effect.flip(toPolarsDtype(schema, {})));

const columnsError = (schema: Record<string, unknown>) =>
  Effect.runSync(Effect.flip(toPolarsColumns(schema, {})));

describe("toPolarsDtype", () => {
  it.each([
    [{ type: "string" }, "pl.String"],
    [{ type: "string", format: "date" }, "pl.Date"],
    [{ type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", format: "date" }, "pl.Date"],
    [{ type: "string", format: "date-time" }, 'pl.Datetime("us", "UTC")'],
    [{ type: "string", enum: ["a", "b"] }, 'pl.Enum(["a", "b"])'],
    [{ type: "integer", exclusiveMinimum: 0 }, "pl.Int64"],
    [{ type: "number", exclusiveMinimum: 0 }, "pl.Float64"],
    [{ type: "boolean" }, "pl.Boolean"],
    [{ type: "array", items: { type: "string" } }, "pl.List(pl.String)"],
    [
      { type: "array", prefixItems: [{ type: "string" }], minItems: 1, items: { type: "string" } },
      "pl.List(pl.String)",
    ],
    [
      { type: "object", properties: { a: { type: "integer" } }, required: ["a"] },
      'pl.Struct({"a": pl.Int64})',
    ],
  ])("maps %j to %s", (schema, expected) => {
    expect(dtype(schema)).toEqual({ dtype: expected, nullable: false });
  });

  it("maps Effect's NullOr (anyOf with null) to a nullable column", () => {
    expect(dtype({ anyOf: [{ type: "number", exclusiveMinimum: 0 }, { type: "null" }] })).toEqual({
      dtype: "pl.Float64",
      nullable: true,
    });
  });

  it("maps a type list with null to a nullable column", () => {
    expect(dtype({ type: ["string", "null"], format: "date" })).toEqual({
      dtype: "pl.Date",
      nullable: true,
    });
  });

  it("follows $defs references, including nullable ones", () => {
    const definitions = { Day: { type: "string", format: "date" } };
    expect(dtype({ $ref: "#/$defs/Day" }, definitions)).toEqual({
      dtype: "pl.Date",
      nullable: false,
    });
    expect(dtype({ anyOf: [{ $ref: "#/$defs/Day" }, { type: "null" }] }, definitions)).toEqual({
      dtype: "pl.Date",
      nullable: true,
    });
  });

  it("maps the nullability of list items away (polars lists hold nulls anyway)", () => {
    expect(dtype({ type: "array", items: { type: ["number", "null"] } })).toEqual({
      dtype: "pl.List(pl.Float64)",
      nullable: false,
    });
  });

  it.each([
    [{ anyOf: [{ type: "string" }, { type: "number" }] }, /unions other than/],
    [{ type: ["string", "number"] }, /not a single type/],
    [{}, /unsupported schema/],
    [{ $ref: "#/$defs/Missing" }, /unresolved reference/],
    [{ type: "array", prefixItems: [{ type: "string" }] }, /single `items` schema/],
  ])("rejects %j", (schema, message) => {
    const error = dtypeError(schema);
    expect(error).toBeInstanceOf(PolarsMappingError);
    expect(error.message).toMatch(message);
  });
});

describe("toPolarsColumns", () => {
  it("keeps property order, and makes optional properties nullable", () => {
    const columns = Effect.runSync(
      toPolarsColumns(
        {
          type: "object",
          properties: {
            date: { type: "string", format: "date" },
            close: { type: "number" },
            note: { type: "string" },
          },
          required: ["date", "close"],
          additionalProperties: false,
        },
        {},
      ),
    );
    expect(columns).toEqual([
      { name: "date", dtype: "pl.Date", nullable: false },
      { name: "close", dtype: "pl.Float64", nullable: false },
      { name: "note", dtype: "pl.String", nullable: true },
    ]);
  });

  it("rejects records, which have no fixed columns", () => {
    const error = columnsError({
      type: "object",
      properties: {},
      additionalProperties: { type: "number" },
    });
    expect(error.message).toMatch(/records/);
  });

  it("rejects schemas that are not objects", () => {
    expect(columnsError({ type: "string" }).message).toMatch(/only object schemas/);
  });
});

describe("rendering", () => {
  it.each([
    ["EodPrice", "EOD_PRICE"],
    ["VarScope", "VAR_SCOPE"],
    ["FxRate", "FX_RATE"],
    ["HTTPRequest", "HTTP_REQUEST"],
  ])("turns %s into %s", (name, expected) => {
    expect(toConstantCase(name)).toBe(expected);
  });

  it("renders the schema and the not-null columns", () => {
    const source = renderPolarsSchema("FxRate", [
      { name: "date", dtype: "pl.Date", nullable: false },
      { name: "rate", dtype: "pl.Float64", nullable: true },
    ]);
    expect(source).toContain(`FX_RATE_SCHEMA: Final[pl.Schema] = pl.Schema(`);
    expect(source).toContain(`        "date": pl.Date,\n        "rate": pl.Float64,`);
    expect(source).toContain(`FX_RATE_NOT_NULL: Final[frozenset[str]] = frozenset({"date"})`);
  });
});
