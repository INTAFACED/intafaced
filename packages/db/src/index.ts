/**
 * @intafaced/db — Drizzle primitives, connections, migration tooling.
 *
 * This package holds NO table definitions. Every service defines its own
 * schema in its own `src/db/schema.ts`, under its own Postgres schema, behind
 * its own role. What lives here is only what must be identical everywhere:
 * column types, connection semantics, transaction isolation, and the test
 * harness.
 */
export * from './claim.js';
export * from './columns.js';
export * from './connection.js';
export * from './infra-journal.js';
export * from './migrate.js';
export {
  assertTestDatabase,
  createTestDatabase,
  createTestDb,
  postgresAvailable,
  postgresRequired,
  resolveTestDatabaseUrl,
  rewriteSchemaSql,
  sweepStaleTestDatabases,
  sweepStaleTestSchemas,
  type TestDatabase,
  type TestDatabaseOptions,
  type TestDb,
  type TestDbOptions,
  type TestMigration,
} from './testing.js';
