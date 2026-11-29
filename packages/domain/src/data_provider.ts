import { Schema } from "effect";

export const DataProviderId = Schema.NonEmptyString.pipe(Schema.brand("DataProviderId"));
export type DataProviderId = typeof DataProviderId.Type;
