/*
    Constructs related to the storage of data fetched/built using the package.
*/

import { Context, Data, Effect, FileSystem, Layer, Path } from "effect";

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

/**
 * Local filesystem-backed `ObjectStore` layer.
 * Uses Effect's platform-agnostic `FileSystem` and `Path` services and writes
 * objects under `rootDir/<key>`, creating parent directories automatically.
 */
export const makeFsObjectStoreLayer = (rootDir: string) =>
  Layer.effect(
    ObjectStore,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const resolvedRoot = path.resolve(rootDir);

      const put: ObjectStoreImpl["put"] = Effect.fn("FsObjectStore.put")(function* (key, body) {
        const filePath = path.resolve(resolvedRoot, key);
        const relative = path.relative(resolvedRoot, filePath);

        // Check that we didn't provide a key that will escape the root directory
        if (relative.startsWith("..") || path.isAbsolute(relative)) {
          return yield* new StorageError({
            key,
            operation: "put",
            cause: new Error(`Key "${key}" escapes root directory "${resolvedRoot}"`),
          });
        }

        const write = Effect.gen(function* () {
          yield* fs.makeDirectory(path.dirname(filePath), { recursive: true });

          if (typeof body === "string") {
            yield* fs.writeFileString(filePath, body);
          } else {
            yield* fs.writeFile(filePath, body);
          }
        });

        yield* write.pipe(
          Effect.mapError((cause) => new StorageError({ key, operation: "put", cause })),
        );
      });

      return ObjectStore.of({ put });
    }),
  );
