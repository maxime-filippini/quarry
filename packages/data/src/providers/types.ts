import { Schema } from "effect";
import { EodhdSymbol } from "#/providers/eodhd/schemas.ts";

// Providers and fetch targets

// NOTE: Union needs to match all supported providers.
export const ProviderId = Schema.Literals(["eodhd"]);
export type ProviderId = typeof ProviderId.Type;

/** What to ask a provider for: the provider, plus the symbol in that provider's format. */
export const ProviderTarget = Schema.Union([
  Schema.Struct({
    providerId: Schema.Literal("eodhd"),
    symbol: EodhdSymbol,
  }),
]);
export type ProviderTarget = typeof ProviderTarget.Type;

// Provider-agnostic fetch payload

export type FetchPayload = {
  readonly body: string | Uint8Array;
  readonly contentType?: string;
  readonly rowCount: number;
};

export type RejectedObservation = {
  readonly index: number;
  readonly raw: unknown;
  readonly reason: string;
  readonly cause: unknown;
};
