import { describe, expect, it } from "vite-plus/test";
import { inlineNullableScalars, stripGeneratorHeader, toOpenApiInput } from "#/pydantic.ts";

describe("inlineNullableScalars", () => {
  it("turns anyOf [scalar, null] into a type list", () => {
    expect(
      inlineNullableScalars({ anyOf: [{ type: "number", exclusiveMinimum: 0 }, { type: "null" }] }),
    ).toEqual({ type: ["number", "null"], exclusiveMinimum: 0 });
  });

  it("leaves references, enums and wider unions alone", () => {
    const ref = { anyOf: [{ $ref: "#/$defs/X" }, { type: "null" }] };
    const enumeration = { anyOf: [{ type: "string", enum: ["a"] }, { type: "null" }] };
    const wide = { anyOf: [{ type: "string" }, { type: "number" }, { type: "null" }] };
    expect(inlineNullableScalars(ref)).toEqual(ref);
    expect(inlineNullableScalars(enumeration)).toEqual(enumeration);
    expect(inlineNullableScalars(wide)).toEqual(wide);
  });

  it("recurses into nested schemas", () => {
    expect(
      inlineNullableScalars({
        properties: { a: { anyOf: [{ type: "null" }, { type: "string" }] } },
      }),
    ).toEqual({ properties: { a: { type: ["string", "null"] } } });
  });
});

describe("toOpenApiInput", () => {
  it("moves definitions to components.schemas and rewrites references", () => {
    const input = toOpenApiInput({
      A: { type: "object", properties: { b: { $ref: "#/$defs/B" } } },
      B: { type: "string" },
    });
    expect(input.components.schemas.A).toEqual({
      type: "object",
      properties: { b: { $ref: "#/components/schemas/B" } },
    });
  });
});

describe("stripGeneratorHeader", () => {
  it("drops the leading comment block", () => {
    expect(stripGeneratorHeader("# generated\n#   filename: x\n\nfrom x import y\n")).toBe(
      "from x import y\n",
    );
  });
});
