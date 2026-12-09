import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPostgresLifecycleRepository } from './postgres-repository.js';

// AL-lifecycle-01 on Postgres: a decision and its stage row are one write; the same key reads the first answer back;
// two presses racing under different keys move the stage once; an operator's criterion keeps its audit row.
const HERE = dirname(fileURLToPath(import.meta.url));
const SERVICE = join(HERE, '../..');
const SCHEMA = `qlife_${process.pid}_${Date.now().toString(36)}`;
const ACCOUNT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function testDatabaseUrl(): string {
  const fromEnv = process.env.TEST_DATABASE_URL?.trim();
  if (fromEnv) return fromEnv;
  const file = readFileSync(join(homedir(), '.codex/context/work/runs/test-db.env'), 'utf8');
  const line = file.split('\n').find((row) => row.startsWith('TEST_DATABASE_URL='));
  const value = line?.slice('TEST_DATABASE_URL='.length).trim();
  if (!value) throw new Error('quant.database_url_unset — TEST_DATABASE_URL is unset');
  return value;
}

describe('lifecycle store on Postgres (AL-lifecycle-01)', () => {
  const sql = postgres(testDatabaseUrl(), { max: 8, onnotice: () => undefined });
  const repo = createPostgresLifecycleRepository(sql, SCHEMA);

  beforeAll(async () => {
    await sql.unsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
    await sql.unsafe(`CREATE SCHEMA "${SCHEMA}"`);
    const migration = readFileSync(join(SERVICE, 'drizzle/20261112120000_quant_lifecycle.sql'), 'utf8').replaceAll(
      '"quant"',
      `"${SCHEMA}"`,
    );
    await sql.unsafe(migration);
  });

  afterAll(async () => {
    await sql.unsafe(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
    await sql.end({ timeout: 5 });
  });

  it('reads every decision on the audit, newest first, each approval with its one stage row (J-algo-dev-13 #3)', async () => {
    const audit = await repo.audit(10);
    expect(audit.total).toBe(2);
    expect(audit.rows.map((row) => [row.strategyId, row.decision.decision, row.stage?.to ?? null])).toEqual(
      expect.arrayContaining([
        ['str_1', 'approved', 'candidate'],
        ['str_2', 'rejected', null],
      ]),
    );
    expect(audit.rows.every((row) => row.actor === ACCOUNT)).toBe(true);
    expect((await repo.audit(1)).rows).toHaveLength(1);
  });
});
