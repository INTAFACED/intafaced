import { spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { postgresAvailable, type TestDatabase } from '@intafaced/db';
import { createTestDatabase } from './fixture-truncate.testkit.js';

/**
 * Native Postgres proofs for identity migrations and constraints:
 *  - Populated upgrade of `kyc_reviewed_by_ck` preserves historical reviewerless rows
 *    while rejecting any new non-pending write with missing timestamp or blank/null reviewer;
 *    its down migration restores the original constraint atomically.
 *  - Two actual `scripts/migrate.ts` processes cannot both apply or reverse one file;
 *    a failed up or down rolls back both DDL and tracking, including first-run bootstrap.
 *  - Populated reversal runs `0023_org_risk_manager.down.sql` before `0022_org_roles.down.sql`
 *    and preserves all organization memberships under the restored owner/member constraint.
 */

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const PKG = join(here, '..');
const DRIZZLE_DIR = join(PKG, 'drizzle');
const TSX = join(PKG, 'node_modules', '.bin', 'tsx');
const KYC_CK_MIGRATION = '20261203051957_kyc_reviewed_by_ck.sql';

const available = await postgresAvailable(URL);

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

function runMigrateProcess(databaseUrl: string, args: string[] = []): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(TSX, ['scripts/migrate.ts', ...args], {
      cwd: PKG,
      env: { ...process.env, DATABASE_URL: databaseUrl },
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

function copyRealMigrationsUpTo(lastUpInclusive: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'intafaced-identity-mig-'));
  const files = readdirSync(DRIZZLE_DIR)
    .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
    .sort();
  for (const up of files) {
    copyFileSync(join(DRIZZLE_DIR, up), join(dir, up));
    const down = up.replace(/\.sql$/, '.down.sql');
    copyFileSync(join(DRIZZLE_DIR, down), join(dir, down));
    if (up === lastUpInclusive) break;
  }
  return dir;
}

function writeFixtureDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'intafaced-identity-mig-fixture-'));
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(join(dir, name), content, 'utf8');
  }
  return dir;
}

if (!available) {
  describe.skip('identity migrations & kyc_reviewed_by_ck (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const dbs: TestDatabase[] = [];
  const tempDirs: string[] = [];

  async function freshDb(): Promise<TestDatabase> {
    const db = await createTestDatabase({ service: 'identity', url: URL });
    dbs.push(db);
    return db;
  }

  afterAll(async () => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
    for (const db of dbs) {
      await db.drop().catch(() => undefined);
    }
  });

  describe('identity migrations & constraints against Postgres', () => {
    it('populated upgrade preserves historical reviewerless rows, enforces non-blank reviewer on new writes, and down restores original constraint atomically', async () => {
      const db = await freshDb();
      const allUps = readdirSync(DRIZZLE_DIR)
        .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
        .sort();
      const kycCkIndex = allUps.indexOf(KYC_CK_MIGRATION);
      expect(kycCkIndex).toBeGreaterThan(0);
      const beforeDir = copyRealMigrationsUpTo(allUps[kycCkIndex - 1]!);
      tempDirs.push(beforeDir);

      // 1. Apply migrations up to just before kyc_reviewed_by_ck tightening.
      const preUp = await runMigrateProcess(db.url, ['--dir', beforeDir]);
      expect(preUp.code, preUp.stderr).toBe(0);

      // 2. Seed a user and a historical reviewerless approved row (valid under 0001).
      const userId = '11111111-1111-4111-8111-111111111111';
      await db.sql`
        INSERT INTO identity.users (id, handle, email, password_hash, status)
        VALUES (${userId}, 'legacyuser', 'legacy@example.com', 'hash', 'active')
      `;
      const [historical] = await db.sql<Array<{ id: string }>>`
        INSERT INTO identity.kyc_records (user_id, tier, jurisdiction, status, reviewed_at, reviewed_by)
        VALUES (${userId}, 'basic', 'DE', 'approved', now(), NULL)
        RETURNING id
      `;

      // 3. Upgrade through the real drizzle directory (applies 20261203051957_kyc_reviewed_by_ck.sql).
      const upgrade = await runMigrateProcess(db.url);
      expect(upgrade.code, upgrade.stderr).toBe(0);

      // Historical row stays intact without a fabricated reviewer.
      const [afterUpgrade] = await db.sql<Array<{ status: string; reviewed_by: string | null }>>`
        SELECT status, reviewed_by FROM identity.kyc_records WHERE id = ${historical!.id}
      `;
      expect(afterUpgrade).toEqual({ status: 'approved', reviewed_by: null });

      // New pending rows still work with NULL reviewed_by and reviewed_at.
      const [pending] = await db.sql<Array<{ id: string }>>`
        INSERT INTO identity.kyc_records (user_id, tier, jurisdiction, status)
        VALUES (${userId}, 'full', 'DE', 'pending')
        RETURNING id
      `;

      // All new non-pending writes without timestamp or non-blank reviewer fail with 23514.
      await expect(
        db.sql`
          INSERT INTO identity.kyc_records (user_id, tier, jurisdiction, status, reviewed_at, reviewed_by)
          VALUES (${userId}, 'full', 'DE', 'approved', now(), NULL)
        `,
      ).rejects.toMatchObject({ code: '23514', constraint_name: 'kyc_reviewed_by_ck' });

      await expect(
        db.sql`
          INSERT INTO identity.kyc_records (user_id, tier, jurisdiction, status, reviewed_at, reviewed_by)
          VALUES (${userId}, 'full', 'DE', 'rejected', now(), '   ')
        `,
      ).rejects.toMatchObject({ code: '23514', constraint_name: 'kyc_reviewed_by_ck' });

      await expect(
        db.sql`
          INSERT INTO identity.kyc_records (user_id, tier, jurisdiction, status, reviewed_at, reviewed_by)
          VALUES (${userId}, 'full', 'DE', 'approved', NULL, 'op-1')
        `,
      ).rejects.toMatchObject({ code: '23514', constraint_name: 'kyc_reviewed_by_ck' });

      await expect(
        db.sql`
          UPDATE identity.kyc_records SET status = 'approved', reviewed_at = now(), reviewed_by = ''
          WHERE id = ${pending!.id}
        `,
      ).rejects.toMatchObject({ code: '23514', constraint_name: 'kyc_reviewed_by_ck' });

      // Valid non-pending write with timestamp and non-blank reviewer succeeds.
      await db.sql`
        UPDATE identity.kyc_records SET status = 'approved', reviewed_at = now(), reviewed_by = 'op-real'
        WHERE id = ${pending!.id}
      `;

      // 4. Reverse only the kyc_reviewed_by_ck migration via the real runner:
      //    remove earlier rows from a copy? No: run the down file atomically in a single-file dir
      //    after keeping only the target row in __migrations, proving atomic down + original constraint restored.
      const downFile = KYC_CK_MIGRATION.replace(/\.sql$/, '.down.sql');
      const onlyCkDir = writeFixtureDir({
        [KYC_CK_MIGRATION]: '',
        [downFile]: readFileSync(join(DRIZZLE_DIR, downFile), 'utf8'),
      });
      tempDirs.push(onlyCkDir);
      await db.sql`DELETE FROM identity.__migrations WHERE name <> ${KYC_CK_MIGRATION}`;

      const downRes = await runMigrateProcess(db.url, ['--down', '--dir', onlyCkDir]);
      expect(downRes.code, downRes.stderr).toBe(0);

      // Original 0001 constraint is back: accepts non-pending with reviewed_at and NULL reviewed_by,
      // still rejects non-pending with NULL reviewed_at.
      await expect(
        db.sql`
          INSERT INTO identity.kyc_records (user_id, tier, jurisdiction, status, reviewed_at, reviewed_by)
          VALUES (${userId}, 'institutional', 'DE', 'approved', now(), NULL)
        `,
      ).resolves.toBeDefined();

      await expect(
        db.sql`
          INSERT INTO identity.kyc_records (user_id, tier, jurisdiction, status, reviewed_at, reviewed_by)
          VALUES (${userId}, 'institutional', 'DE', 'approved', NULL, 'op-1')
        `,
      ).rejects.toMatchObject({ code: '23514', constraint_name: 'kyc_reviewed_by_ck' });
    });

    it('two actual migration processes cannot both apply or reverse one file', async () => {
      const db = await freshDb();
      const fixtureDir = writeFixtureDir({
        '0001_race_check.sql': `
          CREATE TABLE IF NOT EXISTS identity.race_up_log (id serial PRIMARY KEY, note text NOT NULL);
          CREATE TABLE IF NOT EXISTS identity.race_down_log (id serial PRIMARY KEY, note text NOT NULL);
          SELECT pg_sleep(0.2);
          INSERT INTO identity.race_up_log (note) VALUES ('applied');
        `,
        '0001_race_check.down.sql': `
          SELECT pg_sleep(0.2);
          INSERT INTO identity.race_down_log (note) VALUES ('reversed');
        `,
      });
      tempDirs.push(fixtureDir);

      // Two actual processes race on first-run bootstrap + 0001_race_check.sql.
      const [upA, upB] = await Promise.all([
        runMigrateProcess(db.url, ['--dir', fixtureDir]),
        runMigrateProcess(db.url, ['--dir', fixtureDir]),
      ]);
      expect(upA.code, upA.stderr).toBe(0);
      expect(upB.code, upB.stderr).toBe(0);

      const upRows = await db.sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM identity.race_up_log`;
      expect(upRows[0]!.n).toBe(1);
      const tracked = await db.sql<Array<{ name: string }>>`SELECT name FROM identity.__migrations`;
      expect(tracked.map((r) => r.name)).toEqual(['0001_race_check.sql']);

      // Two actual processes race on --down for 0001_race_check.sql.
      const [downA, downB] = await Promise.all([
        runMigrateProcess(db.url, ['--down', '--dir', fixtureDir]),
        runMigrateProcess(db.url, ['--down', '--dir', fixtureDir]),
      ]);
      expect(downA.code, downA.stderr).toBe(0);
      expect(downB.code, downB.stderr).toBe(0);

      const downRows = await db.sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM identity.race_down_log`;
      expect(downRows[0]!.n).toBe(1);
      const trackedAfterDown = await db.sql<Array<{ name: string }>>`SELECT name FROM identity.__migrations`;
      expect(trackedAfterDown).toHaveLength(0);
    });

    it('failed up rolls back both DDL and first-run tracking-table bootstrap, and failed down rolls back both DDL and tracking', async () => {
      // Case A: First-run failure rolls back both DDL and identity.__migrations bootstrap.
      const dbFirstRun = await freshDb();
      const firstRunFailDir = writeFixtureDir({
        '0001_first_fail.sql': `
          CREATE TABLE identity.should_roll_back (id int PRIMARY KEY);
          SELECT 1 / 0;
        `,
        '0001_first_fail.down.sql': `DROP TABLE IF EXISTS identity.should_roll_back;`,
      });
      tempDirs.push(firstRunFailDir);

      const firstFail = await runMigrateProcess(dbFirstRun.url, ['--dir', firstRunFailDir]);
      expect(firstFail.code).not.toBe(0);
      const [firstTables] = await dbFirstRun.sql<Array<{ mig: string | null; ddl: string | null }>>`
        SELECT
          to_regclass('identity.__migrations')::text AS mig,
          to_regclass('identity.should_roll_back')::text AS ddl
      `;
      expect(firstTables).toEqual({ mig: null, ddl: null });

      // Case B: Subsequent up failure (tracking insert trigger) and down failure (tracking delete trigger)
      // each roll back both DDL and tracking atomically.
      const dbAtomicity = await freshDb();
      const step1Dir = writeFixtureDir({
        '0001_base.sql': `CREATE TABLE identity.atomic_base (id int PRIMARY KEY);`,
        '0001_base.down.sql': `DROP TABLE identity.atomic_base;`,
      });
      tempDirs.push(step1Dir);
      expect((await runMigrateProcess(dbAtomicity.url, ['--dir', step1Dir])).code).toBe(0);

      const step2Dir = writeFixtureDir({
        '0001_base.sql': `CREATE TABLE identity.atomic_base (id int PRIMARY KEY);`,
        '0001_base.down.sql': `DROP TABLE identity.atomic_base;`,
        '0002_second.sql': `CREATE TABLE identity.atomic_second (id int PRIMARY KEY);`,
        '0002_second.down.sql': `DROP TABLE identity.atomic_second;`,
      });
      tempDirs.push(step2Dir);

      // Block INSERT on identity.__migrations so tracking fails after 0002 DDL runs.
      await dbAtomicity.sql.unsafe(`
        CREATE OR REPLACE FUNCTION identity.abort_mig_write() RETURNS trigger AS $$
        BEGIN
          RAISE EXCEPTION 'forced tracking failure';
        END;
        $$ LANGUAGE plpgsql;
        CREATE TRIGGER block_mig_insert
          BEFORE INSERT ON identity.__migrations
          FOR EACH ROW EXECUTE FUNCTION identity.abort_mig_write();
      `);
      const upFail = await runMigrateProcess(dbAtomicity.url, ['--dir', step2Dir]);
      expect(upFail.code).not.toBe(0);
      const [afterUpFail] = await dbAtomicity.sql<Array<{ tbl: string | null; count: number }>>`
        SELECT
          to_regclass('identity.atomic_second')::text AS tbl,
          (SELECT count(*)::int FROM identity.__migrations) AS count
      `;
      expect(afterUpFail).toEqual({ tbl: null, count: 1 });

      // Drop INSERT trigger, attach DELETE trigger so down tracking fails after down DDL drops table.
      await dbAtomicity.sql.unsafe(`
        DROP TRIGGER block_mig_insert ON identity.__migrations;
        CREATE TRIGGER block_mig_delete
          BEFORE DELETE ON identity.__migrations
          FOR EACH ROW EXECUTE FUNCTION identity.abort_mig_write();
      `);
      const downFail = await runMigrateProcess(dbAtomicity.url, ['--down', '--dir', step1Dir]);
      expect(downFail.code).not.toBe(0);
      const [afterDownFail] = await dbAtomicity.sql<Array<{ exists: boolean; count: number }>>`
        SELECT
          (to_regclass('identity.atomic_base') IS NOT NULL) AS exists,
          (SELECT count(*)::int FROM identity.__migrations) AS count
      `;
      expect(afterDownFail).toEqual({ exists: true, count: 1 });
    });

    it('populated reverse order handles 0023 risk-manager before 0022 role translation and preserves all memberships', async () => {
      const db = await freshDb();
      const upTo0023 = copyRealMigrationsUpTo('0023_org_risk_manager.sql');
      tempDirs.push(upTo0023);

      const upRes = await runMigrateProcess(db.url, ['--dir', upTo0023]);
      expect(upRes.code, upRes.stderr).toBe(0);

      // Populate users, an org, and all four roles (admin, trader, auditor, risk-manager).
      const adminId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
      const traderId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
      const auditorId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
      const riskId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
      const orgId = '99999999-9999-4999-8999-999999999999';

      for (const [id, handle] of [
        [adminId, 'orgadmin'],
        [traderId, 'orgtrader'],
        [auditorId, 'orgauditor'],
        [riskId, 'orgrisk'],
      ] as const) {
        await db.sql`
          INSERT INTO identity.users (id, handle, email, password_hash, status)
          VALUES (${id}, ${handle}, ${`${handle}@example.com`}, 'hash', 'active')
        `;
      }
      await db.sql`
        INSERT INTO identity.organizations (id, name, created_by)
        VALUES (${orgId}, 'Populated Desk', ${adminId})
      `;
      await db.sql`
        INSERT INTO identity.organization_members (org_id, user_id, role) VALUES
          (${orgId}, ${adminId}, 'admin'),
          (${orgId}, ${traderId}, 'trader'),
          (${orgId}, ${auditorId}, 'auditor'),
          (${orgId}, ${riskId}, 'risk-manager')
      `;

      // Reverse only 0023 and 0022 via the real runner so 0021 tables stay intact to inspect.
      await db.sql`
        DELETE FROM identity.__migrations
        WHERE name NOT IN ('0022_org_roles.sql', '0023_org_risk_manager.sql')
      `;
      const downRes = await runMigrateProcess(db.url, ['--down', '--dir', upTo0023]);
      expect(downRes.code, downRes.stderr).toBe(0);
      expect(downRes.stdout.indexOf('0023_org_risk_manager.down.sql')).toBeLessThan(downRes.stdout.indexOf('0022_org_roles.down.sql'));

      // All 4 memberships survive with translated roles under the restored owner/member CHECK.
      const members = await db.sql<Array<{ user_id: string; role: string }>>`
        SELECT user_id::text, role
        FROM identity.organization_members
        WHERE org_id = ${orgId}
        ORDER BY user_id
      `;
      expect(members).toEqual([
        { user_id: adminId, role: 'owner' },
        { user_id: traderId, role: 'member' },
        { user_id: auditorId, role: 'member' },
        { user_id: riskId, role: 'member' },
      ]);

      // Restored 0021 CHECK refuses admin/trader/auditor/risk-manager now.
      await expect(
        db.sql`
          UPDATE identity.organization_members SET role = 'admin' WHERE org_id = ${orgId} AND user_id = ${adminId}
        `,
      ).rejects.toMatchObject({ code: '23514', constraint_name: 'organization_members_role_ck' });
    });
  });
}
