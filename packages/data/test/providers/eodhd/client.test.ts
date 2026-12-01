import { IsoDate } from "@quarry/domain";
import { ConfigProvider, Effect, Fiber, Layer, Schema } from "effect";
import { HttpClient, type HttpClientError, HttpClientResponse } from "effect/http";
import type * as HttpClientRequest from "effect/http/HttpClientRequest";
import { RateLimiter } from "effect/persistence";
import { TestClock } from "effect/testing";
import { describe, expect, it } from "vite-plus/test";
import { EodhdClient } from "#/providers/eodhd/client.ts";
import { EodhdSymbol } from "#/providers/eodhd/schemas.ts";

const SYMBOL = Schema.decodeUnknownSync(EodhdSymbol)("AAPL.US");
const FROM = Schema.decodeUnknownSync(IsoDate)("2026-01-02");
const TO = Schema.decodeUnknownSync(IsoDate)("2026-01-05");

type MockHandler = (
  request: HttpClientRequest.HttpClientRequest,
  url: URL,
  signal: AbortSignal,
) => Effect.Effect<HttpClientResponse.HttpClientResponse, HttpClientError.HttpClientError>;

const jsonResponse = (
  request: HttpClientRequest.HttpClientRequest,
  body: unknown,
  init?: ResponseInit,
) =>
  HttpClientResponse.fromWeb(
    request,
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json", ...init?.headers },
      ...init,
    }),
  );

const makeTestLayer = (
  handler: MockHandler,
  env: Record<string, string | undefined> = { EODHD_API_KEY: "test-token" },
) => {
  const deps = Layer.mergeAll(
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((req, url, signal) => handler(req, url, signal)),
    ),
    RateLimiter.layer.pipe(Layer.provide(RateLimiter.layerStoreMemory)),
    ConfigProvider.layer(ConfigProvider.fromEnvRecord(env)),
  );

  return EodhdClient.layer.pipe(Layer.provide(deps), Layer.provideMerge(TestClock.layer()));
};

const runWithClient = <A, E>(
  effect: Effect.Effect<A, E, EodhdClient | TestClock.TestClock>,
  handler: MockHandler,
  env?: Record<string, string | undefined>,
) => Effect.runPromise(effect.pipe(Effect.provide(makeTestLayer(handler, env))));

describe("EodhdClient", () => {
  it("sends the expected URL, query params, and headers and decodes EOD bars", async () => {
    let capturedUrl: URL | undefined;
    let capturedAccept: string | undefined;

    const payload = [
      {
        date: "2026-01-02",
        open: 240.25,
        high: 242.5,
        low: 239.1,
        close: 241.8,
        adjusted_close: 241.8,
        volume: 45_120_300,
      },
      {
        date: "2026-01-05",
        open: null,
        high: null,
        low: null,
        close: 244.3,
        adjusted_close: null,
        volume: null,
      },
    ];

    const bars = await runWithClient(
      Effect.gen(function* () {
        const client = yield* EodhdClient;
        return yield* client.getEod({ symbol: SYMBOL, from: FROM, to: TO });
      }),
      (req, url) => {
        capturedUrl = url;
        capturedAccept = req.headers.accept;
        return Effect.succeed(jsonResponse(req, payload));
      },
    );

    expect(capturedUrl?.origin).toBe("https://eodhd.com");
    expect(capturedUrl?.pathname).toBe("/api/eod/AAPL.US");
    expect(capturedUrl?.searchParams.get("api_token")).toBe("test-token");
    expect(capturedUrl?.searchParams.get("fmt")).toBe("json");
    expect(capturedUrl?.searchParams.get("from")).toBe("2026-01-02");
    expect(capturedUrl?.searchParams.get("to")).toBe("2026-01-05");
    expect(capturedAccept).toBe("application/json");
    expect(bars).toEqual(payload);
  });

  it("fetches and decodes EOD bars for a FOREX pair symbol", async () => {
    let capturedUrl: URL | undefined;
    const fxSymbol = Schema.decodeUnknownSync(EodhdSymbol)("EURUSD.FOREX");

    const payload = [
      {
        date: "2026-01-02",
        open: 1.17442,
        high: 1.17653,
        low: 1.17139,
        close: 1.17235,
        adjusted_close: 1.17235,
        volume: 0,
      },
    ];

    const bars = await runWithClient(
      Effect.gen(function* () {
        const client = yield* EodhdClient;
        return yield* client.getEod({ symbol: fxSymbol, from: FROM, to: TO });
      }),
      (req, url) => {
        capturedUrl = url;
        return Effect.succeed(jsonResponse(req, payload));
      },
    );

    expect(capturedUrl?.pathname).toBe("/api/eod/EURUSD.FOREX");
    expect(bars).toEqual(payload);
  });

  it("respects EODHD_BASE_URL config override", async () => {
    let capturedUrl: URL | undefined;

    await runWithClient(
      Effect.gen(function* () {
        const client = yield* EodhdClient;
        return yield* client.getEod({ symbol: SYMBOL, from: FROM, to: TO });
      }),
      (req, url) => {
        capturedUrl = url;
        return Effect.succeed(jsonResponse(req, []));
      },
      {
        EODHD_API_KEY: "test-token",
        EODHD_BASE_URL: "https://sandbox.example.com/v2",
      },
    );

    expect(capturedUrl?.origin).toBe("https://sandbox.example.com");
    expect(capturedUrl?.pathname).toBe("/v2/eod/AAPL.US");
  });

  it("maps 401 to EodhdAuthError without retrying", async () => {
    let attempts = 0;

    const error = await runWithClient(
      Effect.gen(function* () {
        const client = yield* EodhdClient;
        return yield* Effect.flip(client.getEod({ symbol: SYMBOL, from: FROM, to: TO }));
      }),
      (req) => {
        attempts += 1;
        return Effect.succeed(
          HttpClientResponse.fromWeb(req, new Response("Unauthenticated", { status: 401 })),
        );
      },
    );

    expect(error._tag).toBe("EodhdAuthError");
    expect(attempts).toBe(1);
  });

  it("maps 402 to EodhdQuotaExceededError without retrying", async () => {
    let attempts = 0;

    const error = await runWithClient(
      Effect.gen(function* () {
        const client = yield* EodhdClient;
        return yield* Effect.flip(client.getEod({ symbol: SYMBOL, from: FROM, to: TO }));
      }),
      (req) => {
        attempts += 1;
        return Effect.succeed(
          HttpClientResponse.fromWeb(req, new Response("Quota exceeded", { status: 402 })),
        );
      },
    );

    expect(error._tag).toBe("EodhdQuotaExceededError");
    expect(attempts).toBe(1);
  });

  it("maps 404 to EodhdTickerNotFoundError with the requested symbol without retrying", async () => {
    let attempts = 0;
    const missing = Schema.decodeUnknownSync(EodhdSymbol)("MISSING.US");

    const error = await runWithClient(
      Effect.gen(function* () {
        const client = yield* EodhdClient;
        return yield* Effect.flip(client.getEod({ symbol: missing, from: FROM, to: TO }));
      }),
      (req) => {
        attempts += 1;
        return Effect.succeed(
          HttpClientResponse.fromWeb(req, new Response("Ticker Not Found.", { status: 404 })),
        );
      },
    );

    expect(error._tag).toBe("EodhdTickerNotFoundError");
    if (error._tag === "EodhdTickerNotFoundError") {
      expect(error.symbol).toBe(missing);
    }
    expect(attempts).toBe(1);
  });

  it("maps invalid JSON responses to EodhdDecodeError", async () => {
    const error = await runWithClient(
      Effect.gen(function* () {
        const client = yield* EodhdClient;
        return yield* Effect.flip(client.getEod({ symbol: SYMBOL, from: FROM, to: TO }));
      }),
      (req) =>
        Effect.succeed(
          HttpClientResponse.fromWeb(req, new Response("not-valid-json", { status: 200 })),
        ),
    );

    expect(error._tag).toBe("EodhdDecodeError");
  });

  it("maps schema validation failures to EodhdDecodeError", async () => {
    const error = await runWithClient(
      Effect.gen(function* () {
        const client = yield* EodhdClient;
        return yield* Effect.flip(client.getEod({ symbol: SYMBOL, from: FROM, to: TO }));
      }),
      (req) =>
        Effect.succeed(
          jsonResponse(req, [
            {
              date: "2026-02-30", // invalid calendar date
              open: 100,
              high: 105,
              low: 99,
              close: 102,
              adjusted_close: 102,
              volume: 1000,
            },
          ]),
        ),
    );

    expect(error._tag).toBe("EodhdDecodeError");
  });

  it("retries transient 500 responses and succeeds when upstream recovers", async () => {
    let attempts = 0;

    const bars = await runWithClient(
      Effect.gen(function* () {
        const client = yield* EodhdClient;
        const fiber = yield* Effect.forkChild(
          client.getEod({ symbol: SYMBOL, from: FROM, to: TO }),
        );

        // Advance virtual time past exponential backoffs (200ms, 400ms)
        yield* TestClock.adjust("200 millis");
        yield* TestClock.adjust("400 millis");

        return yield* Fiber.join(fiber);
      }),
      (req) => {
        attempts += 1;
        if (attempts < 3) {
          return Effect.succeed(
            HttpClientResponse.fromWeb(req, new Response("Internal Server Error", { status: 500 })),
          );
        }
        return Effect.succeed(jsonResponse(req, []));
      },
    );

    expect(attempts).toBe(3);
    expect(bars).toEqual([]);
  });

  it("returns EodhdTransportError with status after exhausting 500 retries", async () => {
    let attempts = 0;

    const error = await runWithClient(
      Effect.gen(function* () {
        const client = yield* EodhdClient;
        const fiber = yield* Effect.forkChild(
          Effect.flip(client.getEod({ symbol: SYMBOL, from: FROM, to: TO })),
        );

        // 3 retries with exponential(200ms): 200ms, 400ms, 800ms
        yield* TestClock.adjust("200 millis");
        yield* TestClock.adjust("400 millis");
        yield* TestClock.adjust("800 millis");

        return yield* Fiber.join(fiber);
      }),
      (req) => {
        attempts += 1;
        return Effect.succeed(
          HttpClientResponse.fromWeb(req, new Response("Bad Gateway", { status: 502 })),
        );
      },
    );

    expect(attempts).toBe(4); // 1 initial attempt + 3 retries
    expect(error._tag).toBe("EodhdTransportError");
    if (error._tag === "EodhdTransportError") {
      expect(error.status).toBe(502);
    }
  });

  it("honors Retry-After on 429 responses via the rate limiter and succeeds on retry", async () => {
    let attempts = 0;

    const bars = await runWithClient(
      Effect.gen(function* () {
        const client = yield* EodhdClient;
        const fiber = yield* Effect.forkChild(
          client.getEod({ symbol: SYMBOL, from: FROM, to: TO }),
        );

        // Not enough time yet — should still be waiting on the 5s Retry-After delay
        yield* TestClock.adjust("4 seconds");
        expect(attempts).toBe(1);

        // Cross the 5s Retry-After threshold
        yield* TestClock.adjust("1 second");
        return yield* Fiber.join(fiber);
      }),
      (req) => {
        attempts += 1;
        if (attempts === 1) {
          return Effect.succeed(
            HttpClientResponse.fromWeb(
              req,
              new Response("Too Many Requests", {
                status: 429,
                headers: { "Retry-After": "5" },
              }),
            ),
          );
        }
        return Effect.succeed(jsonResponse(req, []));
      },
    );

    expect(attempts).toBe(2);
    expect(bars).toEqual([]);
  });

  it("times out hanging requests and fails with EodhdTransportError after retries", async () => {
    let attempts = 0;

    const error = await runWithClient(
      Effect.gen(function* () {
        const client = yield* EodhdClient;
        const fiber = yield* Effect.forkChild(
          Effect.flip(client.getEod({ symbol: SYMBOL, from: FROM, to: TO })),
        );

        // Attempt 1 times out at 10s, backoff 200ms, attempt 2 at +10s, backoff 400ms,
        // attempt 3 at +10s, backoff 800ms, attempt 4 at +10s.
        yield* TestClock.adjust("10 seconds");
        yield* TestClock.adjust("200 millis");
        yield* TestClock.adjust("10 seconds");
        yield* TestClock.adjust("400 millis");
        yield* TestClock.adjust("10 seconds");
        yield* TestClock.adjust("800 millis");
        yield* TestClock.adjust("10 seconds");

        return yield* Fiber.join(fiber);
      }),
      () => {
        attempts += 1;
        return Effect.never;
      },
    );

    expect(attempts).toBe(4);
    expect(error._tag).toBe("EodhdTransportError");
  });

  it("fails layer construction with ConfigError when EODHD_API_KEY is missing", async () => {
    const error = await Effect.runPromise(
      Effect.gen(function* () {
        yield* EodhdClient;
      }).pipe(Effect.provide(makeTestLayer(() => Effect.die("should not run"), {})), Effect.flip),
    );

    expect(error._tag).toBe("ConfigError");
  });
});
