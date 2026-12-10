import { Context, Data, Effect, Layer } from "effect";
import { type ProviderId } from "#/symbols.ts";
import { type FetchPayload } from "#/providers/types.ts";
import { ObjectStore } from "#/storage.ts";

export const rawDatasetKey = (providerId: ProviderId, key: string): string =>
  `raw/${providerId}/${key}.json`;

export class WriteError extends Data.TaggedError("WriteError")<{
  readonly cause: unknown;
}> {}

export type WriterInput = {
  readonly key: string;
  readonly providerId: ProviderId;
  readonly payload: FetchPayload;
};

export type WriterOutput = { readonly key: string; readonly rowCount: number };

export interface DatasetWriterImpl {
  readonly write: (input: WriterInput) => Effect.Effect<WriterOutput, WriteError>;
}

export class DatasetWriter extends Context.Service<DatasetWriter, DatasetWriterImpl>()(
  "@quarry/data/writer/DatasetWriter",
) {
  static readonly layer = Layer.effect(
    DatasetWriter,
    Effect.gen(function* () {
      const store = yield* ObjectStore;

      const write: DatasetWriterImpl["write"] = (input: WriterInput) => {
        const key = rawDatasetKey(input.providerId, input.key);

        return Effect.gen(function* () {
          // Do the actual writing using the object store
          yield* store.put(key, input.payload.body, {
            contentType: input.payload.contentType,
          });

          // Return the metadata
          return { key, rowCount: input.payload.rowCount };
        }).pipe(
          Effect.catchTags({
            StorageError: (e) => Effect.fail(new WriteError({ cause: e })),
          }),
        );
      };

      return DatasetWriter.of({ write });
    }),
  );
}
