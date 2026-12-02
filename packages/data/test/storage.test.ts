import { NodeServices } from "@effect/platform-node";
import { Effect, FileSystem, Layer, Path, PlatformError, Stream } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { makeFsObjectStoreLayer, ObjectStore } from "#/storage.ts";

const concatChunks = (chunks: ReadonlyArray<Uint8Array>): Uint8Array => {
  const totalLength = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
  const combined = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
};

const runWithTempFsStore = <A, E>(
  program: (ctx: {
    readonly rootDir: string;
  }) => Effect.Effect<A, E, ObjectStore | FileSystem.FileSystem | Path.Path>,
) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const rootDir = yield* fs.makeTempDirectoryScoped({ prefix: "quarry-storage-test-" });
        return yield* program({ rootDir }).pipe(Effect.provide(makeFsObjectStoreLayer(rootDir)));
      }),
    ).pipe(Effect.provide(NodeServices.layer)),
  );

describe("FsObjectStore", () => {
  it("writes a string to nested keys and reads it back via text, bytes, and stream", async () => {
    const key = "raw/eodhd/daily-eod-prices/AAPL.json";
    const payload = JSON.stringify([{ date: "2026-01-02", close: 241.8, currency: "€" }]);

    const result = await runWithTempFsStore(() =>
      Effect.gen(function* () {
        const store = yield* ObjectStore;
        yield* store.put(key, payload, { contentType: "application/json" });

        const object = yield* store.get(key);
        const text = yield* object.text();
        const bytes = yield* object.bytes();
        const streamed = concatChunks(yield* Stream.runCollect(object.stream));

        return {
          key: object.key,
          size: object.size,
          contentType: object.contentType,
          text,
          bytes,
          streamed,
        };
      }),
    );

    const expectedBytes = new TextEncoder().encode(payload);
    expect(result.key).toBe(key);
    expect(result.size).toBe(expectedBytes.byteLength);
    expect(result.contentType).toBeUndefined();
    expect(result.text).toBe(payload);
    expect(result.bytes).toBeInstanceOf(Uint8Array);
    expect(new Uint8Array(result.bytes)).toEqual(expectedBytes);
    expect(result.streamed).toEqual(expectedBytes);
  });

  it("round-trips binary Uint8Array payloads", async () => {
    const key = "binary/sample.bin";
    const payload = new Uint8Array([0, 1, 2, 127, 128, 254, 255]);

    const result = await runWithTempFsStore(() =>
      Effect.gen(function* () {
        const store = yield* ObjectStore;
        yield* store.put(key, payload);

        const object = yield* store.get(key);
        const bytes = yield* object.bytes();
        const streamed = concatChunks(yield* Stream.runCollect(object.stream));

        return { size: object.size, bytes, streamed };
      }),
    );

    expect(result.size).toBe(payload.byteLength);
    expect(result.bytes).toBeInstanceOf(Uint8Array);
    expect(new Uint8Array(result.bytes)).toEqual(payload);
    expect(result.streamed).toEqual(payload);
  });

  it("overwrites an existing object on subsequent put", async () => {
    const key = "raw/overwrite.txt";

    const result = await runWithTempFsStore(() =>
      Effect.gen(function* () {
        const store = yield* ObjectStore;
        yield* store.put(key, "first version");
        yield* store.put(key, "v2");

        const object = yield* store.get(key);
        const text = yield* object.text();
        return { size: object.size, text };
      }),
    );

    expect(result.text).toBe("v2");
    expect(result.size).toBe(2);
  });

  it("fails with ObjectNotFoundError when the key does not exist", async () => {
    const key = "raw/missing/file.json";

    const error = await runWithTempFsStore(() =>
      Effect.gen(function* () {
        const store = yield* ObjectStore;
        return yield* Effect.flip(store.get(key));
      }),
    );

    expect(error._tag).toBe("ObjectNotFoundError");
    if (error._tag === "ObjectNotFoundError") {
      expect(error.key).toBe(key);
    }
  });

  it("fails with ObjectNotFoundError when the key resolves to a directory", async () => {
    const error = await runWithTempFsStore(() =>
      Effect.gen(function* () {
        const store = yield* ObjectStore;
        yield* store.put("nested/dir/file.txt", "hello");
        return yield* Effect.flip(store.get("nested/dir"));
      }),
    );

    expect(error._tag).toBe("ObjectNotFoundError");
    if (error._tag === "ObjectNotFoundError") {
      expect(error.key).toBe("nested/dir");
    }
  });

  it("fails with StorageError when a key escapes the root directory on put or get", async () => {
    const { putEscape, getEscape, absoluteEscape } = await runWithTempFsStore(() =>
      Effect.gen(function* () {
        const store = yield* ObjectStore;
        const putEscape = yield* Effect.flip(store.put("../escape.txt", "nope"));
        const getEscape = yield* Effect.flip(store.get("../escape.txt"));
        const absoluteEscape = yield* Effect.flip(store.get("/etc/passwd"));
        return { putEscape, getEscape, absoluteEscape };
      }),
    );

    expect(putEscape._tag).toBe("StorageError");
    expect(putEscape.key).toBe("../escape.txt");
    expect(putEscape.operation).toBe("put");

    expect(getEscape._tag).toBe("StorageError");
    if (getEscape._tag === "StorageError") {
      expect(getEscape.key).toBe("../escape.txt");
      expect(getEscape.operation).toBe("get");
    }

    expect(absoluteEscape._tag).toBe("StorageError");
    if (absoluteEscape._tag === "StorageError") {
      expect(absoluteEscape.key).toBe("/etc/passwd");
      expect(absoluteEscape.operation).toBe("get");
    }
  });

  it("maps non-NotFound filesystem errors on get to StorageError", async () => {
    const key = "restricted.json";
    const permissionDeniedFs = FileSystem.layerNoop({
      stat: () =>
        Effect.fail(
          PlatformError.systemError({
            _tag: "PermissionDenied",
            module: "FileSystem",
            method: "stat",
          }),
        ),
    });

    const layer = makeFsObjectStoreLayer("/tmp/quarry-test").pipe(
      Layer.provide(Layer.mergeAll(permissionDeniedFs, Path.layer)),
    );

    const error = await Effect.runPromise(
      Effect.gen(function* () {
        const store = yield* ObjectStore;
        return yield* Effect.flip(store.get(key));
      }).pipe(Effect.provide(layer)),
    );

    expect(error._tag).toBe("StorageError");
    if (error._tag === "StorageError") {
      expect(error.key).toBe(key);
      expect(error.operation).toBe("get");
      expect(PlatformError.isPlatformError(error.cause)).toBe(true);
    }
  });

  it("maps read errors on bytes, text, and stream to StorageError if the file disappears after get", async () => {
    const key = "ephemeral.txt";

    const { bytesError, textError, streamError } = await runWithTempFsStore(({ rootDir }) =>
      Effect.gen(function* () {
        const store = yield* ObjectStore;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        yield* store.put(key, "temporary");
        const object = yield* store.get(key);

        // Remove the file after get() succeeded to trigger read-time errors
        yield* fs.remove(path.join(rootDir, key));

        const bytesError = yield* Effect.flip(object.bytes());
        const textError = yield* Effect.flip(object.text());
        const streamError = yield* Effect.flip(Stream.runCollect(object.stream));

        return { bytesError, textError, streamError };
      }),
    );

    for (const error of [bytesError, textError, streamError]) {
      expect(error._tag).toBe("StorageError");
      expect(error.key).toBe(key);
      expect(error.operation).toBe("get");
    }
  });
});
