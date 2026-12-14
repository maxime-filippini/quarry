import { Config, Context, Effect, flow, Layer, Redacted, Schedule, Schema } from "effect";
import { EodhdEodPriceBar, EodhdEodPriceResponse, EodhdSymbol } from "./schemas.ts";
import { IsoDate } from "@quarry/domain";
import {
  EodhdAuthError,
  EodhdDecodeError,
  EodhdError,
  EodhdQuotaExceededError,
  EodhdTickerNotFoundError,
  EodhdTransportError,
} from "./errors.ts";
import { RateLimiter } from "effect/persistence";
import { HttpClient, HttpClientError, HttpClientRequest, HttpClientResponse } from "effect/http";

const EODHD_DEFAULT_BASE_URL = "https://eodhd.com/api";

export const EodhdConfig = Config.all({
  apiKey: Config.Redacted("EODHD_API_KEY"),
  baseUrl: Config.String("EODHD_BASE_URL").pipe(Config.withDefault(EODHD_DEFAULT_BASE_URL)),
});

// The interface of the client, what needs to be implemented
interface EodhdClientImpl {
  readonly getEod: (params: {
    readonly symbol: EodhdSymbol;
    readonly from: IsoDate;
    readonly to: IsoDate;
  }) => Effect.Effect<ReadonlyArray<EodhdEodPriceBar>, EodhdError>;
}

const mapEodhdError = (
  error: HttpClientError.HttpClientError | RateLimiter.RateLimiterError | Schema.SchemaError,
  symbol: EodhdSymbol,
): EodhdError => {
  if (Schema.isSchemaError(error)) {
    return new EodhdDecodeError({ cause: error });
  }

  if (HttpClientError.isHttpClientError(error)) {
    switch (error.reason._tag) {
      case "StatusCodeError": {
        const status = error.reason.response.status;
        if (status === 401) return new EodhdAuthError({ cause: error });
        if (status === 402) return new EodhdQuotaExceededError({ cause: error });
        if (status === 404) return new EodhdTickerNotFoundError({ symbol });
        return new EodhdTransportError({ status, cause: error });
      }
      case "DecodeError":
      case "EmptyBodyError":
        return new EodhdDecodeError({ cause: error });
      default:
        return new EodhdTransportError({ cause: error });
    }
  }

  // RateLimiterError
  return new EodhdTransportError({ cause: error });
};

// The service
export class EodhdClient extends Context.Service<EodhdClient, EodhdClientImpl>()(
  "@quarry/data/providers/eodhd/client/EodhdClient",
) {
  static readonly layer = Layer.effect(
    EodhdClient,
    Effect.gen(function* () {
      const config = yield* EodhdConfig;
      const baseClient = yield* HttpClient.HttpClient;
      const limiter = yield* RateLimiter.RateLimiter;

      const client = baseClient.pipe(
        HttpClient.mapRequest(
          flow(
            HttpClientRequest.prependUrl(config.baseUrl),
            HttpClientRequest.appendUrlParams({
              api_token: Redacted.value(config.apiKey),
              fmt: "json",
            }),
            HttpClientRequest.acceptJson,
          ),
        ),
        HttpClient.filterStatusOk,
        HttpClient.timeout("10 seconds"),

        HttpClient.withRateLimiter({
          limiter,
          key: "eodhd",
          limit: 900,
          window: "1 minute",
          algorithm: "token-bucket",
          times: 3,
        }),
        HttpClient.retryTransient({
          schedule: Schedule.exponential("200 millis"),
          times: 3,
        }),
      );

      const getEod = Effect.fn("EodhdClient.getEod")(function* ({
        symbol,
        from,
        to,
      }: {
        readonly symbol: EodhdSymbol;
        readonly from: IsoDate;
        readonly to: IsoDate;
      }) {
        return yield* client.get(`/eod/${symbol}`, { urlParams: { from, to } }).pipe(
          Effect.flatMap(HttpClientResponse.schemaBodyJson(EodhdEodPriceResponse)),
          Effect.mapError((error) => mapEodhdError(error, symbol)),
        );
      });

      return EodhdClient.of({ getEod });
    }),
  );
}
