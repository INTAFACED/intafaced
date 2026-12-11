
/**
 * P2P EXPORT AND ERASURE — stage 1.
 *
 * Postgres is real because every claim here is about rows: what came back, what
 * is gone, and what is still there on purpose. The interesting assertions are
 * the LAST two in each test — an erase is only correct if you can also say what
 * it did not do.
 *
 * Public `offers.create` still named-refuses until OWNER KMS (Q-p2p). This
 * file drives `P2pService` + `P2pErasure` directly. Fixture rails here are
 * not a live method registry.
 *
 * H8a PG-hard: this file never `describe.skip` / `postgresAvailable`. CI uses
 * TEST_DATABASE_URL (per-run database via `createTestDatabase` so schema-qualified
 * `p2p.*` SQL stays on `p2p`). Local without that env starts Testcontainers
 * `postgres:16-alpine`. Docker/PG down is a failed suite, not a green skip.
 */






