import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { Effect, Layer, Stream } from "effect";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlConnection from "effect/sql/SqlConnection";
import { SqlError, UnknownError } from "effect/sql/SqlError";
import * as Statement from "effect/sql/Statement";

const REPO_ROOT = resolve(import.meta.dirname, "../../../..");
export const INITIAL_MIGRATION_SQL = readFileSync(
  resolve(REPO_ROOT, "infra/quarry/migrations/0001_initial_schema.sql"),
  "utf8",
);
export const SEED_SQL = readFileSync(resolve(REPO_ROOT, "infra/quarry/seed/0001_seed.sql"), "utf8");

const toSqlError = (cause: unknown, operation: "execute" | "prepare") =>
  new SqlError({
    reason: new UnknownError({
      cause,
      message: `SQLite ${operation} failed`,
      operation,
    }),
  });

const normalizeRow = (row: unknown): Record<string, unknown> => ({
  ...(row as Record<string, unknown>),
});

export const makeTestSqliteDatabase = (options?: { readonly seed?: boolean }): DatabaseSync => {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(INITIAL_MIGRATION_SQL);
  if (options?.seed ?? true) {
    db.exec(SEED_SQL);
  }
  return db;
};

/**
 * In-memory `node:sqlite` implementation of Effect's `SqlClient` using the
 * same SQLite statement compiler that `@effect/sql-d1` uses in production.
 */
export const makeTestSqliteClientLayer = (db: DatabaseSync) => {
  const compiler = Statement.makeCompilerSqlite();

  const runRows = <A = Record<string, unknown>>(sql: string, params: ReadonlyArray<unknown>) =>
    Effect.try({
      try: () =>
        db
          .prepare(sql)
          .all(...(params as ReadonlyArray<SQLInputValue>))
          .map(normalizeRow) as ReadonlyArray<A>,
      catch: (cause) => toSqlError(cause, "execute"),
    });

  const connection: SqlConnection.Connection = {
    execute(sql, params, transformRows) {
      return transformRows ? Effect.map(runRows(sql, params), transformRows) : runRows(sql, params);
    },
    executeRaw(sql, params) {
      return runRows(sql, params);
    },
    executeValues(sql, params) {
      return Effect.map(runRows(sql, params), (rows) => rows.map((row) => Object.values(row)));
    },
    executeValuesUnprepared(sql, params) {
      return Effect.map(runRows(sql, params), (rows) => rows.map((row) => Object.values(row)));
    },
    executeUnprepared(sql, params, transformRows) {
      return transformRows ? Effect.map(runRows(sql, params), transformRows) : runRows(sql, params);
    },
    executeStream() {
      return Stream.die("executeStream not implemented in test sqlite client");
    },
  };

  return Layer.effect(
    SqlClient.SqlClient,
    Effect.gen(function* () {
      yield* Effect.addFinalizer(() => Effect.sync(() => db.close()));
      return yield* SqlClient.make({
        driver: "sqlite-test",
        acquirer: Effect.succeed(connection),
        compiler,
        transactionAcquirer: Effect.die("transactions are not supported in D1"),
        spanAttributes: [["db.system.name", "sqlite"]],
      }).pipe(Effect.provideServiceEffect(Reactivity.Reactivity, Reactivity.make));
    }),
  );
};
