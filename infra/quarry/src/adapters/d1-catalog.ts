import type { QueryDatabaseClient } from "@alchemy.run/cloudflare/D1";
import * as SQL from "@alchemy.run/cloudflare/D1/SQL";
import {
  sqlAssetRepositoryLayer,
  sqlDatasetRouterLayer,
  sqlProviderSymbolRepositoryLayer,
} from "@quarry/data";
import { Layer } from "effect";

/**
 * Wires the D1 binding into Effect's `SqlClient` and provides the SQL-backed
 * catalog repositories (`AssetRepository`, `ProviderSymbolRepository`,
 * `DatasetRouter`) defined in `@quarry/data`.
 */
export const makeD1CatalogLayer = (client: QueryDatabaseClient) =>
  Layer.mergeAll(
    sqlAssetRepositoryLayer,
    sqlProviderSymbolRepositoryLayer,
    sqlDatasetRouterLayer,
  ).pipe(Layer.provide(SQL.D1Layer(client)));
