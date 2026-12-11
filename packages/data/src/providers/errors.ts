import type { MarketDatasetId } from "@quarry/domain";
import { Data } from "effect";
import type { ProviderId } from "#/providers/types.ts";

// Provider-agnostic fetch errors

/** Provider rejected authentication (e.g. missing, invalid, or expired API key). */
export class FetchAuthError extends Data.TaggedError("FetchAuthError")<{
  readonly provider: ProviderId;
  readonly cause?: unknown;
}> {}

/** Provider rejected the request due to plan limits or exhausted API quota/credits. */
export class FetchQuotaExceededError extends Data.TaggedError("FetchQuotaExceededError")<{
  readonly provider: ProviderId;
  readonly cause?: unknown;
}> {}

/** Provider reported that the requested symbol does not exist or has no coverage. */
export class FetchNotFoundError extends Data.TaggedError("FetchNotFoundError")<{
  readonly provider: ProviderId;
  readonly symbol: string;
}> {}

/** Provider returned a response that could not be parsed or failed schema validation. */
export class FetchDecodeError extends Data.TaggedError("FetchDecodeError")<{
  readonly provider: ProviderId;
  readonly cause?: unknown;
}> {}

/** Network failure, timeout, rate-limiter error, or unexpected HTTP status from the provider. */
export class FetchTransportError extends Data.TaggedError("FetchTransportError")<{
  readonly provider: ProviderId;
  readonly status?: number;
  readonly cause: unknown;
}> {}

/** The routed provider does not support fetching the requested dataset type. */
export class UnsupportedProviderDatasetError extends Data.TaggedError(
  "UnsupportedProviderDatasetError",
)<{
  readonly provider: ProviderId;
  readonly datasetId: MarketDatasetId;
}> {}

export type FetchError =
  | FetchAuthError
  | FetchQuotaExceededError
  | FetchNotFoundError
  | FetchDecodeError
  | FetchTransportError
  | UnsupportedProviderDatasetError;
