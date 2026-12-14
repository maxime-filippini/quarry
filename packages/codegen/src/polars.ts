/**
 * JSON Schema → polars schema.
 *
 * A small emitter: it maps each property of an object schema to a polars
 * dtype, written as Python source (`pl.Float64`, `pl.List(pl.String)`, ...).
 *
 * Polars has no non-null dtypes: every column can hold nulls. Nullability is
 * therefore reported separately, and the Python file exposes the columns that
 * must not contain nulls as their own constant.
 */
import type { JsonSchema } from "effect";

export interface PolarsColumn {
  readonly name: string;
  /** Python source for the polars dtype, e.g. `pl.Date`. */
  readonly dtype: string;
  /** True when the value may be null or the property is optional. */
  readonly nullable: boolean;
}

export class PolarsMappingError extends Error {
  constructor(path: string, reason: string) {
    super(`Cannot map ${path} to a polars dtype: ${reason}`);
    this.name = "PolarsMappingError";
  }
}

type Schema = JsonSchema.JsonSchema;

const isNullSchema = (schema: Schema) => schema.type === "null";

const resolve = (schema: Schema, definitions: JsonSchema.Definitions, path: string): Schema => {
  const ref = schema.$ref;
  if (typeof ref !== "string") return schema;
  const name = ref.replace(/^#\/\$defs\//, "");
  const target = definitions[name];
  if (target === undefined || name === ref) {
    throw new PolarsMappingError(path, `unresolved reference ${ref}`);
  }
  return resolve(target, definitions, path);
};

/**
 * Splits a nullable schema into its non-null part. Handles both spellings:
 * `anyOf: [X, { type: "null" }]` (what Effect emits for `Schema.NullOr`) and
 * `type: [T, "null"]`.
 */
const unwrapNullable = (schema: Schema, path: string): { schema: Schema; nullable: boolean } => {
  const union = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(union)) {
    const members = union as ReadonlyArray<Schema>;
    const nonNull = members.filter((member) => !isNullSchema(member));
    if (nonNull.length !== 1) {
      throw new PolarsMappingError(
        path,
        "unions other than `X | null` have no polars equivalent (a column has one dtype)",
      );
    }
    return { schema: nonNull[0], nullable: nonNull.length !== members.length };
  }
  if (Array.isArray(schema.type)) {
    const types = schema.type as ReadonlyArray<string>;
    const nonNull = types.filter((type) => type !== "null");
    if (nonNull.length !== 1) {
      throw new PolarsMappingError(path, `type ${JSON.stringify(types)} is not a single type`);
    }
    return { schema: { ...schema, type: nonNull[0] }, nullable: nonNull.length !== types.length };
  }
  return { schema, nullable: false };
};

const pyString = (value: string) => JSON.stringify(value);

/**
 * Maps one JSON Schema to a polars dtype (as Python source) plus whether the
 * value is nullable.
 */
export const toPolarsDtype = (
  input: Schema,
  definitions: JsonSchema.Definitions,
  path = "#",
): { dtype: string; nullable: boolean } => {
  const { schema: unwrapped, nullable } = unwrapNullable(resolve(input, definitions, path), path);
  const schema = resolve(unwrapped, definitions, path);
  const dtype = (() => {
    switch (schema.type) {
      case "string": {
        if (Array.isArray(schema.enum)) {
          return `pl.Enum([${(schema.enum as ReadonlyArray<string>).map(pyString).join(", ")}])`;
        }
        switch (schema.format) {
          case "date":
            return "pl.Date";
          case "date-time":
            return `pl.Datetime("us", "UTC")`;
          default:
            return "pl.String";
        }
      }
      case "integer":
        return "pl.Int64";
      case "number":
        return "pl.Float64";
      case "boolean":
        return "pl.Boolean";
      case "null":
        return "pl.Null";
      case "array": {
        const items = schema.items;
        if (items === undefined || typeof items !== "object" || Array.isArray(items)) {
          throw new PolarsMappingError(path, "arrays need a single `items` schema");
        }
        const inner = toPolarsDtype(items as Schema, definitions, `${path}/items`);
        return `pl.List(${inner.dtype})`;
      }
      case "object": {
        const columns = toPolarsColumns(schema, definitions, path);
        const fields = columns.map((column) => `${pyString(column.name)}: ${column.dtype}`);
        return `pl.Struct({${fields.join(", ")}})`;
      }
      default:
        throw new PolarsMappingError(
          path,
          `unsupported schema ${JSON.stringify(schema)} (polars needs a concrete type)`,
        );
    }
  })();
  return { dtype, nullable };
};

/**
 * Maps an object schema to polars columns, in property order. A property that
 * is not `required` is nullable: a missing value is stored as null.
 */
export const toPolarsColumns = (
  input: Schema,
  definitions: JsonSchema.Definitions,
  path = "#",
): ReadonlyArray<PolarsColumn> => {
  const schema = resolve(input, definitions, path);
  const properties = schema.properties as Record<string, Schema> | undefined;
  if (schema.type !== "object" || properties === undefined) {
    throw new PolarsMappingError(path, "only object schemas with `properties` map to columns");
  }
  if (typeof schema.additionalProperties === "object") {
    throw new PolarsMappingError(
      path,
      "records (`additionalProperties` schemas) have no fixed columns",
    );
  }
  const required = new Set((schema.required as ReadonlyArray<string> | undefined) ?? []);
  return Object.entries(properties).map(([name, property]) => {
    const { dtype, nullable } = toPolarsDtype(property, definitions, `${path}/properties/${name}`);
    return { name, dtype, nullable: nullable || !required.has(name) };
  });
};

/** `EodPrice` → `EOD_PRICE`. */
export const toConstantCase = (name: string) =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .toUpperCase();

/** Renders the Python constants for one contract. */
export const renderPolarsSchema = (name: string, columns: ReadonlyArray<PolarsColumn>) => {
  const constant = toConstantCase(name);
  const notNull = columns
    .filter((column) => !column.nullable)
    .map((column) => pyString(column.name));
  return [
    `${constant}_SCHEMA: Final[pl.Schema] = pl.Schema(`,
    "    {",
    ...columns.map((column) => `        ${pyString(column.name)}: ${column.dtype},`),
    "    }",
    ")",
    `"""Polars schema for \`${name}\` rows. Every polars column accepts nulls."""`,
    "",
    `${constant}_NOT_NULL: Final[frozenset[str]] = frozenset(${notNull.length === 0 ? "" : `{${notNull.join(", ")}}`})`,
    `"""Columns of \`${name}\` that must not contain nulls."""`,
  ].join("\n");
};
