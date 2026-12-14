/*
    Constructs related to the storage of data fetched/built using the package.
*/

import { ByteSize, Context, Data, Effect, FileSystem, Layer, Path, Stream } from "effect";

export class StorageError extends Data.TaggedError("StorageError")<{
  readonly key: string;
  readonly operation: keyof ObjectStoreImpl;
  readonly cause: unknown;
}> {}

export class ObjectNotFoundError extends Data.TaggedError("ObjectNotFoundError")<{
  readonly key: string;
}> {}

export type StoredObject = {
  readonly key: string;
  readonly contentType?: string;
  readonly size?: number;
  readonly stream: Stream.Stream<Uint8Array, StorageError>;
  readonly bytes: () => Effect.Effect<Uint8Array, StorageError>;
  readonly text: () => Effect.Effect<string, StorageError>;
};

export interface ObjectStoreImpl {
  readonly get: (key: string) => Effect.Effect<StoredObject, ObjectNotFoundError | StorageError>;
  readonly put: (
    key: string,
    body: string | Uint8Array,
    options?: { readonly contentType?: string },
  ) => Effect.Effect<void, StorageError>;
}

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

      const resolveKey = (key: string, operation: "put" | "get") => {
        const filePath = path.resolve(resolvedRoot, key);
        const relative = path.relative(resolvedRoot, filePath);

        if (relative.startsWith("..") || path.isAbsolute(relative)) {
          return Effect.fail(
            new StorageError({
              key,
              operation,
              cause: new Error(`Key "${key}" escapes root directory "${resolvedRoot}"`),
            }),
          );
        }

        return Effect.succeed(filePath);
      };

      const get: ObjectStoreImpl["get"] = Effect.fn("FsObjectStore.get")(function* (key) {
        const filePath = yield* resolveKey(key, "get");

        const info = yield* fs.stat(filePath).pipe(
          Effect.catchReason(
            "PlatformError",
            "NotFound",
            () => Effect.fail(new ObjectNotFoundError({ key })),
            (_reason, error) =>
              Effect.fail(new StorageError({ key, operation: "get", cause: error })),
          ),
        );

        // Guard against someone passing a directory path as a key
        if (info.type !== "File") {
          return yield* new ObjectNotFoundError({ key });
        }

        const mapReadError = (cause: unknown) => new StorageError({ key, operation: "get", cause });

        return {
          key,
          size: Number(ByteSize.toBigInt(info.size)),
          stream: fs.stream(filePath).pipe(Stream.mapError(mapReadError)),
          bytes: () => fs.readFile(filePath).pipe(Effect.mapError(mapReadError)),
          text: () => fs.readFileString(filePath).pipe(Effect.mapError(mapReadError)),
        };
      });

      const put: ObjectStoreImpl["put"] = Effect.fn("FsObjectStore.put")(function* (key, body) {
        const filePath = yield* resolveKey(key, "put");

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

      return ObjectStore.of({ get, put });
    }),
  );
