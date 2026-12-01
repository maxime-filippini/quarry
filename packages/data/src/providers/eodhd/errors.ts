import { Data } from "effect";
import type { EodhdSymbol } from "./schemas.ts";

export class EodhdAuthError extends Data.TaggedError("EodhdAuthError")<{
  readonly cause?: unknown;
}> {}

export class EodhdQuotaExceededError extends Data.TaggedError("EodhdQuotaExceededError")<{
  readonly cause?: unknown;
}> {}

export class EodhdTickerNotFoundError extends Data.TaggedError("EodhdTickerNotFoundError")<{
  readonly symbol: EodhdSymbol;
}> {}

export class EodhdTransportError extends Data.TaggedError("EodhdTransportError")<{
  readonly status?: number;
  readonly cause: unknown;
}> {}

export class EodhdDecodeError extends Data.TaggedError("EodhdDecodeError")<{
  readonly cause?: unknown;
}> {}

export type EodhdError =
  | EodhdTickerNotFoundError
  | EodhdDecodeError
  | EodhdTransportError
  | EodhdAuthError
  | EodhdQuotaExceededError;
