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
import { Data, Effect, type JsonSchema } from "effect";

export interface PolarsColumn {
  readonly name: string;
  /** Python source for the polars dtype, e.g. `pl.Date`. */
  readonly dtype: string;
  /** True when the value may be null or the property is optional. */
  readonly nullable: boolean;
}

export class PolarsMappingError extends Data.TaggedError("PolarsMappingError")<{
  /** JSON pointer to the schema that has no polars equivalent. */
  readonly path: string;
  readonly reason: string;
}> {
  override get message() {
    return `Cannot map ${this.path} to a polars dtype: ${this.reason}`;
  }
}

type Schema = JsonSchema.JsonSchema;

const isNullSchema = (schema: Schema) => schema.type === "null";

const resolve = (
  schema: Schema,
  definitions: JsonSchema.Definitions,
  path: string,
): Effect.Effect<Schema, PolarsMappingError> => {
  const ref = schema.$ref;
  if (typeof ref !== "string") return Effect.succeed(schema);
  const name = ref.replace(/^#\/\$defs\//, "");
  const target = definitions[name];
  if (target === undefined || name === ref) {
    return Effect.fail(new PolarsMappingError({ path, reason: `unresolved reference ${ref}` }));
  }
  return Effect.suspend(() => resolve(target, definitions, path));
};

/**
 * Splits a nullable schema into its non-null part. Handles both spellings:
 * `anyOf: [X, { type: "null" }]` (what Effect emits for `Schema.NullOr`) and
 * `type: [T, "null"]`.
 */
const unwrapNullable = (
  schema: Schema,
  path: string,
): Effect.Effect<{ schema: Schema; nullable: boolean }, PolarsMappingError> => {
  const union = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(union)) {
    const members = union as ReadonlyArray<Schema>;
    const nonNull = members.filter((member) => !isNullSchema(member));
    if (nonNull.length !== 1) {
      return Effect.fail(
        new PolarsMappingError({
          path,
          reason: "unions other than `X | null` have no polars equivalent (a column has one dtype)",
        }),
      );
    }
    return Effect.succeed({ schema: nonNull[0], nullable: nonNull.length !== members.length });
  }
  if (Array.isArray(schema.type)) {
    const types = schema.type as ReadonlyArray<string>;
    const nonNull = types.filter((type) => type !== "null");
    if (nonNull.length !== 1) {
      return Effect.fail(
        new PolarsMappingError({
          path,
          reason: `type ${JSON.stringify(types)} is not a single type`,
        }),
      );
    }
    return Effect.succeed({
      schema: { ...schema, type: nonNull[0] },
      nullable: nonNull.length !== types.length,
    });
  }
  return Effect.succeed({ schema, nullable: false });
};

const pyString = (value: string) => JSON.stringify(value);

/** The polars dtype (as Python source) of a resolved, non-null schema. */
const dtypeOf = (
  schema: Schema,
  definitions: JsonSchema.Definitions,
  path: string,
): Effect.Effect<string, PolarsMappingError> => {
  switch (schema.type) {
    case "string": {
      if (Array.isArray(schema.enum)) {
        const members = (schema.enum as ReadonlyArray<string>).map(pyString).join(", ");
        return Effect.succeed(`pl.Enum([${members}])`);
      }
      switch (schema.format) {
        case "date":
          return Effect.succeed("pl.Date");
        case "date-time":
          return Effect.succeed(`pl.Datetime("us", "UTC")`);
        default:
          return Effect.succeed("pl.String");
      }
    }
    case "integer":
      return Effect.succeed("pl.Int64");
    case "number":
      return Effect.succeed("pl.Float64");
    case "boolean":
      return Effect.succeed("pl.Boolean");
    case "null":
      return Effect.succeed("pl.Null");
    case "array": {
      const items = schema.items;
      if (items === undefined || typeof items !== "object" || Array.isArray(items)) {
        return Effect.fail(
          new PolarsMappingError({ path, reason: "arrays need a single `items` schema" }),
        );
      }
      return toPolarsDtype(items as Schema, definitions, `${path}/items`).pipe(
        Effect.map((inner) => `pl.List(${inner.dtype})`),
      );
    }
    case "object":
      return toPolarsColumns(schema, definitions, path).pipe(
        Effect.map((columns) => {
          const fields = columns.map((column) => `${pyString(column.name)}: ${column.dtype}`);
          return `pl.Struct({${fields.join(", ")}})`;
        }),
      );
    default:
      return Effect.fail(
        new PolarsMappingError({
          path,
          reason: `unsupported schema ${JSON.stringify(schema)} (polars needs a concrete type)`,
        }),
      );
  }
};

/**
 * Maps one JSON Schema to a polars dtype (as Python source) plus whether the
 * value is nullable.
 */
export const toPolarsDtype = (
  input: Schema,
  definitions: JsonSchema.Definitions,
  path = "#",
): Effect.Effect<{ dtype: string; nullable: boolean }, PolarsMappingError> =>
  Effect.gen(function* () {
    const resolved = yield* resolve(input, definitions, path);
    const { schema: unwrapped, nullable } = yield* unwrapNullable(resolved, path);
    const schema = yield* resolve(unwrapped, definitions, path);
    const dtype = yield* dtypeOf(schema, definitions, path);
    return { dtype, nullable };
  });

/**
 * Maps an object schema to polars columns, in property order. A property that
 * is not `required` is nullable: a missing value is stored as null.
 */
export const toPolarsColumns = (
  input: Schema,
  definitions: JsonSchema.Definitions,
  path = "#",
): Effect.Effect<ReadonlyArray<PolarsColumn>, PolarsMappingError> =>
  Effect.gen(function* () {
    const schema = yield* resolve(input, definitions, path);
    const properties = schema.properties as Record<string, Schema> | undefined;
    if (schema.type !== "object" || properties === undefined) {
      return yield* new PolarsMappingError({
        path,
        reason: "only object schemas with `properties` map to columns",
      });
    }
    if (typeof schema.additionalProperties === "object") {
      return yield* new PolarsMappingError({
        path,
        reason: "records (`additionalProperties` schemas) have no fixed columns",
      });
    }
    const required = new Set((schema.required as ReadonlyArray<string> | undefined) ?? []);
    return yield* Effect.forEach(Object.entries(properties), ([name, property]) =>
      toPolarsDtype(property, definitions, `${path}/properties/${name}`).pipe(
        Effect.map(({ dtype, nullable }) => ({
          name,
          dtype,
          nullable: nullable || !required.has(name),
        })),
      ),
    );
  });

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
