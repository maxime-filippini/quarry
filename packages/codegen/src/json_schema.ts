/**
 * Effect Schema → JSON Schema (draft 2020-12).
 *
 * This is the only place that reads Effect schemas. Everything downstream
 * (pydantic, polars) works on the JSON Schema documents produced here.
 */
import { type JsonSchema, Schema } from "effect";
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
export const toContractDocument = (contract: Contract, comment: string): ContractDocument => {
  const document = Schema.toJsonSchemaDocument(
    contract.schema.annotate({ identifier: contract.name }),
    { onExcessProperty: "error" },
  );
  if (document.schema.$ref !== definitionRef(contract.name)) {
    throw new Error(
      `Expected ${contract.name} to compile to a reference to its own definition, got ${JSON.stringify(document.schema)}`,
    );
  }
  return {
    $schema: DRAFT_2020_12,
    $comment: comment,
    title: contract.name,
    $ref: definitionRef(contract.name),
    $defs: document.definitions,
  };
};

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
): JsonSchema.Definitions => {
  const merged: Record<string, JsonSchema.JsonSchema> = {};
  for (const document of documents) {
    for (const [name, schema] of Object.entries(document.$defs)) {
      const existing = merged[name];
      if (existing !== undefined && JSON.stringify(existing) !== JSON.stringify(schema)) {
        throw new Error(
          `Definition "${name}" differs between contracts. Give one of them a different identifier.`,
        );
      }
      merged[name] = schema;
    }
  }
  return merged;
};
