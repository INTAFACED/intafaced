import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CustodyApprovalService, type TaskExecution } from './service.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

async function openAdmin(): Promise<{ url: string; stop: () => Promise<void> }> {
  const envUrl = process.env.TEST_DATABASE_URL?.trim();
  if (envUrl) return { url: envUrl, stop: async () => undefined };
  const container = await testPostgres('postgres:16-alpine')
    .withDatabase('intafaced_custody_approvals_test')
    .withUsername('intafaced')
    .withPassword('intafaced')
    .start();
  return { url: container.getConnectionUri(), stop: async () => void (await container.stop()) };
}

const INITIATOR = 'founder-a';
const SECOND = 'founder-b';
const THIRD = 'founder-c';

describe('custody task approvals (real Postgres)', () => {
  let adminStop: () => Promise<void> = async () => undefined;
  let db!: TestDatabase;

  beforeAll(async () => {
    const admin = await openAdmin();
    adminStop = admin.stop;
    db = await createTestDatabase({ service: 'pay', url: admin.url, migrations });
  }, 120_000);

  afterAll(async () => {
    await db?.drop();
    await adminStop();
  }, 30_000);

  // Catches: a custody task running before the owner-set quorum of distinct active approvers is reached (#15153); the count check is one runtime comparison that types, schemas and lint cannot see, and no other test drives this service.
  it('runs a task only once the required number of approvers other than the initiator approve', async () => {
    const ran: TaskExecution[] = [];
    const svc = new CustodyApprovalService({
      sql: db.sql,
      configAppliers: { policy: async (task) => void ran.push(task) },
    });
    await svc.setQuorum(INITIATOR, { kind: 'config', requiredApprovals: 2, expirySeconds: 3600 });
    for (const userId of [INITIATOR, SECOND, THIRD]) {
      await svc.registerApprover(INITIATOR, { userId, label: userId, role: 'founder' });
    }
    const task = await svc.proposeConfig(INITIATOR, {
      scope: 'policy',
      title: 'TEST policy change',
      payload: { rule: 'TEST' },
      clientRef: 'quorum-two-approvers',
    });

    await expect(svc.approve(INITIATOR, task.id, task.payloadHash)).rejects.toMatchObject({
      code: 'custody_approval.initiator_cannot_decide',
    });
    const one = await svc.approve(SECOND, task.id, task.payloadHash);
    expect(one).toMatchObject({ status: 'pending', approvalCount: 1 });
    expect(ran).toHaveLength(0);

    const two = await svc.approve(THIRD, task.id, task.payloadHash);
    expect(two).toMatchObject({ status: 'executed', approvalCount: 2 });
    expect(ran.map((t) => t.idempotencyKey)).toEqual([`custody-task:${task.id}`]);
  });
});
