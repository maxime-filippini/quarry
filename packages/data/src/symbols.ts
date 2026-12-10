import { AssetId, type FxPair } from "@quarry/domain";
import { Context, Data, Effect, Layer, Match, Option, Schema } from "effect";
import { SqlClient, SqlSchema } from "effect/sql";
import { EodhdSymbol, fxPairToEodhdSymbol } from "#/providers/eodhd/schemas.ts";

// NOTE: Union needs to match all supported providers.
// This target will be used by the fetcher next in the chain.
export const ProviderId = Schema.Literals(["eodhd"]);
export type ProviderId = typeof ProviderId.Type;

export const ProviderTarget = Schema.Union([
  Schema.Struct({
    provider: Schema.Literal("eodhd"),
    symbol: EodhdSymbol,
  }),
]);
export type ProviderTarget = typeof ProviderTarget.Type;

const ProviderSymbolRow = Schema.Union([
  Schema.Struct({
    provider_id: Schema.Literal("eodhd"),
    symbol: EodhdSymbol,
  }),
]);

export const resolveFxProviderTarget = (pair: FxPair, provider: ProviderId): ProviderTarget =>
  Match.value(provider).pipe(
    Match.when("eodhd", () => ({
      provider: "eodhd" as const,
      symbol: fxPairToEodhdSymbol(pair),
    })),
    Match.exhaustive,
  );

// Errors
export class AssetNotFoundForProviderError extends Data.TaggedError(
  "AssetNotFoundForProviderError",
)<{
  readonly assetId: AssetId;
  readonly providerId: ProviderId;
}> {}

export class ProviderSymbolRepositoryError extends Data.TaggedError(
  "ProviderSymbolRepositoryError",
)<{
  readonly cause: unknown;
}> {}

export interface ProviderSymbolRepositoryImpl {
  readonly getSymbol: (
    assetId: AssetId,
    provider: ProviderId,
  ) => Effect.Effect<ProviderTarget, ProviderSymbolRepositoryError | AssetNotFoundForProviderError>;
}

export class ProviderSymbolRepository extends Context.Service<
  ProviderSymbolRepository,
  ProviderSymbolRepositoryImpl
>()("@quarry/data/symbols/ProviderSymbolRepository") {}

export const sqlProviderSymbolRepositoryLayer = Layer.effect(
  ProviderSymbolRepository,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    const findSymbol = SqlSchema.findOneOption({
      Request: Schema.Struct({
        assetId: AssetId,
        providerId: ProviderId,
      }),
      Result: ProviderSymbolRow,
      execute: ({ assetId, providerId }) => sql`
        SELECT provider_id, symbol
        FROM provider_symbols
        WHERE asset_id = ${assetId} AND provider_id = ${providerId}
      `,
    });

    const getSymbol: ProviderSymbolRepositoryImpl["getSymbol"] = Effect.fn(
      "SqlProviderSymbolRepository.getSymbol",
    )(function* (assetId, providerId) {
      const row = yield* findSymbol({ assetId, providerId }).pipe(
        Effect.mapError((cause) => new ProviderSymbolRepositoryError({ cause })),
      );

      if (Option.isNone(row)) {
        return yield* new AssetNotFoundForProviderError({ assetId, providerId });
      }

      return {
        provider: row.value.provider_id,
        symbol: row.value.symbol,
      };
    });

    return ProviderSymbolRepository.of({ getSymbol });
  }),
);

export type SymbolMappingEntry = {
  readonly assetId: AssetId;
  readonly target: ProviderTarget;
};

export const makeInMemoryProviderSymbolRepository = (
  entries: ReadonlyArray<SymbolMappingEntry>,
) => {
  // Go from structured entries to the string map we need for lookup. Avoids
  // issues related to the specification, keeping type safety until we don't
  // need it anymore.
  const stringMap = new Map(
    entries.map((e) => [`${e.target.provider}:${e.assetId}`, e.target] as const),
  );

  const getSymbol: ProviderSymbolRepositoryImpl["getSymbol"] = (assetId, providerId) => {
    const found = stringMap.get(`${providerId}:${assetId}`);

    if (found !== undefined) {
      return Effect.succeed(found);
    }

    return Effect.fail(new AssetNotFoundForProviderError({ assetId, providerId }));
  };

  return Layer.succeed(ProviderSymbolRepository, ProviderSymbolRepository.of({ getSymbol }));
};
