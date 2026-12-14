/**
 * Effect Schema → JSON Schema (draft 2020-12).
 *
 * This is the only place that reads Effect schemas. Everything downstream
 * (pydantic, polars) works on the JSON Schema documents produced here.
 */
import { Data, Effect, type JsonSchema, Schema } from "effect";
import type { Contract } from "#/registry.ts";

export const DRAFT_2020_12 = "https://json-schema.org/draft/2020-12/schema";

/** A standalone JSON Schema document, as written to `generated/jsonschema/`. */
export interface ContractDocument {
  readonly $schema: typeof DRAFT_2020_12;
  readonly $comment: string;
  readonly title: string;
  readonly $ref: string;
  readonly $defs: JsonSchema.Definitions;
}

export const definitionRef = (name: string) => `#/$defs/${name}`;

/** A contract's schema did not compile to the JSON Schema shape codegen expects. */
export class ContractCompileError extends Data.TaggedError("ContractCompileError")<{
  readonly contract: string;
  readonly reason: string;
}> {
  override get message() {
    return `Cannot compile ${this.contract} to JSON Schema: ${this.reason}`;
  }
}

/** One definition name is used for two different schemas. */
export class DefinitionConflictError extends Data.TaggedError("DefinitionConflictError")<{
  readonly name: string;
}> {
  override get message() {
    return `Definition "${this.name}" differs between contracts. Give one of them a different identifier.`;
  }
}

/**
 * Builds the JSON Schema document for one contract.
 *
 * The schema gets an `identifier` annotation so that the root becomes a named
 * definition (`$defs.<name>`) instead of an inline schema. Every root then has
 * the same shape, which makes merging documents straightforward.
 *
 * `onExcessProperty: "error"` emits `additionalProperties: false`, matching
 * the "forbid unknown fields" behaviour we want on the Python side.
 */
export const toContractDocument = Effect.fn("toContractDocument")(function* (
  contract: Contract,
  comment: string,
) {
  const document = yield* Effect.try({
    try: () =>
      Schema.toJsonSchemaDocument(contract.schema.annotate({ identifier: contract.name }), {
        onExcessProperty: "error",
      }),
    catch: (cause) => new ContractCompileError({ contract: contract.name, reason: String(cause) }),
  });
  if (document.schema.$ref !== definitionRef(contract.name)) {
    return yield* new ContractCompileError({
      contract: contract.name,
      reason: `expected a reference to its own definition, got ${JSON.stringify(document.schema)}`,
    });
  }
  const result: ContractDocument = {
    $schema: DRAFT_2020_12,
    $comment: comment,
    title: contract.name,
    $ref: definitionRef(contract.name),
    $defs: document.definitions,
  };
  return result;
});

/**
 * Merges the definitions of several documents into one pool.
 *
 * Two documents may share a definition (for example two contracts that both
 * use `VarModel`). That is fine as long as both copies are identical; a name
 * that means two different things is an error, because the generated Python
 * would silently keep only one of them.
 */
export const mergeDefinitions = (
  documents: ReadonlyArray<ContractDocument>,
): Effect.Effect<JsonSchema.Definitions, DefinitionConflictError> =>
  Effect.gen(function* () {
    const merged: Record<string, JsonSchema.JsonSchema> = {};
    for (const document of documents) {
      for (const [name, schema] of Object.entries(document.$defs)) {
        const existing = merged[name];
        if (existing !== undefined && JSON.stringify(existing) !== JSON.stringify(schema)) {
          return yield* new DefinitionConflictError({ name });
        }
        merged[name] = schema;
      }
    }
    return merged;
  });
