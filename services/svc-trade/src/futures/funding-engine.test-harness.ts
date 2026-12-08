/**
 * Test-only helpers for the funding rate engine suites: a real-Postgres database with every svc-trade migration,
 * parameter seeding, and sample seeding. All figures passed in by tests are TEST fixtures, not owner numbers.
 * Not imported by production modules.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');

export async function openFundingTestDb(): Promise<TestDatabase> {
  const migrations = readdirSync(drizzle)
    .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
    .sort()
    .map((file) => readFileSync(join(drizzle, file), 'utf8'));
  const rawUrl = process.env.TEST_DATABASE_URL?.trim();
  if (!rawUrl) throw new Error('TEST_DATABASE_URL is unset; this suite does not start Docker');
  const parsed = new URL(rawUrl);
  const name = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!name.endsWith('_test')) parsed.pathname = '/intafaced_test';
  return createTestDatabase({ service: 'trade', url: parsed.toString(), migrations });
}

export async function truncateFundingTables(db: TestDatabase): Promise<void> {
  await db.sql`TRUNCATE trade.funding_rate_samples, trade.funding_index_sources, trade.funding_params,
    trade.operator_audit, trade.operator_requests`;
  // Published periods are immutable by trigger; a test reset drops the triggers' protection with TRUNCATE, which
  // row-level triggers do not intercept.
  await db.sql`TRUNCATE trade.funding_rate_periods`;
}
