/**
 * JSON Schema → pydantic v2 models, through datamodel-code-generator.
 *
 * datamodel-code-generator runs with `uvx`, pinned to one version so the
 * output is reproducible (the drift check compares it byte for byte).
 */
import { execFile } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { JsonSchema } from "effect";

export const DATAMODEL_CODE_GENERATOR = "datamodel-code-generator==0.112.0";
/** Matches `requires-python` of `services/processing`. */
export const TARGET_PYTHON = "3.14";

type Schema = JsonSchema.JsonSchema;

/**
 * Rewrites `anyOf: [X, { type: "null" }]` into `X` with `type: [T, "null"]`
 * when X is a plain scalar schema. Both mean the same in JSON Schema, but
 * datamodel-code-generator turns the `anyOf` form into one extra `RootModel`
 * class per field (`Open`, `High`, ...) instead of `Annotated[float | None, ...]`.
 */
export const inlineNullableScalars = (schema: unknown): unknown => {
  if (Array.isArray(schema)) return schema.map(inlineNullableScalars);
  if (schema === null || typeof schema !== "object") return schema;
  const record = schema as Schema;
  const anyOf = record.anyOf;
  if (Array.isArray(anyOf) && anyOf.length === 2 && Object.keys(record).length === 1) {
    const [first, second] = anyOf as ReadonlyArray<Schema>;
    const [value, nullish] = second.type === "null" ? [first, second] : [second, first];
    const isScalar =
      typeof value.type === "string" &&
      ["string", "number", "integer", "boolean"].includes(value.type) &&
      value.enum === undefined;
    if (nullish.type === "null" && Object.keys(nullish).length === 1 && isScalar) {
      return { ...value, type: [value.type, "null"] };
    }
  }
  return Object.fromEntries(
    Object.entries(record).map(([key, value]) => [key, inlineNullableScalars(value)]),
  );
};

/**
 * Wraps the definitions in an OpenAPI 3.1 document (whose schemas are JSON
 * Schema 2020-12). With plain JSON Schema input, datamodel-code-generator
 * always emits a class for the root schema; a `components.schemas` pool gives
 * exactly one class per definition and nothing else.
 */
export const toOpenApiInput = (definitions: JsonSchema.Definitions) => {
  const rewritten = JSON.parse(
    JSON.stringify(inlineNullableScalars(definitions)).replaceAll(
      '"#/$defs/',
      '"#/components/schemas/',
    ),
  ) as JsonSchema.Definitions;
  return {
    openapi: "3.1.0",
    info: { title: "Quarry contracts", version: "0.0.0" },
    paths: {},
    components: { schemas: rewritten },
  };
};

/**
 * Base class of every generated model. datamodel-code-generator can only set a
 * few `ConfigDict` keys itself, and `allow_inf_nan` is not one of them.
 */
export const BASE_MODULE = "_base";
export const BASE_CLASS = "ContractModel";
export const renderBaseModule = () =>
  [
    "from pydantic import BaseModel, ConfigDict",
    "",
    "",
    `class ${BASE_CLASS}(BaseModel):`,
    '    """Base of every generated model: immutable, strict about fields and numbers."""',
    "",
    "    model_config = ConfigDict(",
    "        frozen=True,",
    '        # Unknown fields are an error, as with `onExcessProperty: "error"` in Effect.',
    '        extra="forbid",',
    "        # Effect's `Schema.Finite` rejects NaN and infinities. JSON Schema has no",
    "        # keyword for that, so it is enforced here for every float field.",
    "        allow_inf_nan=False,",
    "    )",
    "",
  ].join("\n");

const datamodelCodegenArgs = (input: string, output: string) => [
  "--python",
  TARGET_PYTHON,
  "--from",
  DATAMODEL_CODE_GENERATOR,
  "datamodel-codegen",
  "--input",
  input,
  "--input-file-type",
  "openapi",
  "--output",
  output,
  "--output-model-type",
  "pydantic_v2.BaseModel",
  "--target-python-version",
  TARGET_PYTHON,
  // Every model extends `ContractModel` from the `_base.py` module written next to it.
  "--base-class",
  `.${BASE_MODULE}.${BASE_CLASS}`,
  // Also repeated per model: unknown fields are an error.
  "--extra-fields",
  "forbid",
  // `Literal["historical"]` instead of a one-member enum class.
  "--enum-field-as-literal",
  "one",
  // `Field(discriminator="type")` on tagged unions.
  "--infer-union-discriminators",
  // `type VarModel = Annotated[...]` instead of a `RootModel` wrapper.
  "--use-type-alias",
  "--use-annotated",
  "--field-constraints",
  "--use-standard-collections",
  "--use-union-operator",
  "--use-double-quotes",
  "--formatters",
  "builtin",
  "--disable-timestamp",
  "--disable-warnings",
];

const execFileAsync = promisify(execFile);

/**
 * Runs datamodel-code-generator on the definitions and returns the generated
 * Python source, without its own header (the caller adds Quarry's).
 */
export const generatePydanticModels = async (
  definitions: JsonSchema.Definitions,
  workDir: string,
): Promise<string> => {
  const input = join(workDir, "openapi.json");
  const output = join(workDir, "models.py");
  await writeFile(input, JSON.stringify(toOpenApiInput(definitions), null, 2));
  try {
    await execFileAsync("uvx", datamodelCodegenArgs(input, output));
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr ?? "";
    throw new Error(
      `datamodel-codegen failed (is uv installed? https://docs.astral.sh/uv/):\n${stderr}`,
      { cause: error },
    );
  }
  const source = await readFile(output, "utf8");
  return stripGeneratorHeader(source);
};

/** Drops datamodel-codegen's `# generated by ...` comment block. */
export const stripGeneratorHeader = (source: string) => {
  const lines = source.split("\n");
  let start = 0;
  while (start < lines.length && (lines[start].startsWith("#") || lines[start].trim() === "")) {
    start++;
  }
  return lines.slice(start).join("\n");
};
