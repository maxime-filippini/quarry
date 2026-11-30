/*
    Constructs related to the storage of data fetched/built using the package.
*/

import { Context, Data, Effect } from "effect";

export class StorageError extends Data.TaggedError("StorageError")<{
  readonly key: string;
  readonly operation: "put";
  readonly cause: unknown;
}> {}

export type ObjectStoreImpl = {
  readonly put: (
    key: string,
    body: string | Uint8Array,
    options?: { readonly contentType?: string },
  ) => Effect.Effect<void, StorageError>;
};

export class ObjectStore extends Context.Service<ObjectStore, ObjectStoreImpl>()(
  "@quarry/data/storage/ObjectStore",
) {}
