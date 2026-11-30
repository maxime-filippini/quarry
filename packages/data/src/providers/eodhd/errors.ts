import { Data } from "effect";
import { EodhdSymbol } from "./schemas.ts";
import { AssetId } from "@quarry/domain";
import { StorageError } from "../../storage.ts";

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

/** Error triggered when an asset's ID is not a valid EODHD symbol. */
export class EodhdInvalidSymbolError extends Data.TaggedError("EodhdInvalidSymbolError")<{
  readonly assetId: AssetId;
  readonly cause: unknown;
}> {}

/** These errors only affect part of a load batch and will not lead to the
 * entire batch failing.
 */
export type EodhdSoftError =
  | EodhdInvalidSymbolError
  | EodhdTickerNotFoundError
  | EodhdDecodeError
  | EodhdTransportError;

/** These errors are fatal for the entire batch being loaded. */
export type EodhdFatalError = EodhdAuthError | EodhdQuotaExceededError | StorageError;

export type EodhdError =
  | EodhdTickerNotFoundError
  | EodhdDecodeError
  | EodhdTransportError
  | EodhdAuthError
  | EodhdQuotaExceededError;
