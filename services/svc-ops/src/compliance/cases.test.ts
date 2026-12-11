import { describe, expect, it } from 'vitest';
import postgres from 'postgres';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { createTestDatabase } from '@intafaced/db';
import { migrateOutreach } from '../db/migrate.js';
import { OpsService } from '../ops-service.js';
import { createOpsRouter } from '../router.js';
import { createMemoryComplianceStore, createPgComplianceStore, type ComplianceStore } from './store.js';

const SECRET = 'a-ops-mount-test-edge-secret-long-enough';
const ALICE = '11111111-1111-4111-8111-111111111111';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-ops' });

function principal(userId: string, overrides: Partial<Principal> = {}): Principal {
  return {
    sub: userId,
    userId,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['admin:compliance', 'admin:write'],
    tier: 'none',
    mfa: true,
    expiresAt: new Date(Date.now() + 60_000),
    ...overrides,
  } as Principal;
}

async function signed(p: Principal) {
  const raw = encodePrincipal(p);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-signed',
  });
}

const NOW = '2026-10-20T12:00:00.000Z';
async function api(store: ComplianceStore | undefined, p: Principal) {
  return createOpsRouter(new OpsService(), undefined, { now: () => NOW, ...(store ? { compliance: store } : {}) }).createCaller(
    await signed(p),
  );
}


function suite(name: string, open: () => Promise<{ store: ComplianceStore; close: () => Promise<void> }>) {
}


suite('compliance over the memory store', async () => ({ store: createMemoryComplianceStore(), close: async () => undefined }));

describe.runIf(Boolean(process.env.TEST_DATABASE_URL))('compliance on real PostgreSQL', () => {
  const open = async () => {
    const database = await createTestDatabase({ service: 'ops' });
    const sql = postgres(database.url, { max: 6, onnotice: () => undefined });
    await migrateOutreach(sql);
    return {
      store: createPgComplianceStore(sql),
      close: async () => {
        await sql.end();
        await database.drop();
      },
    };
  };
  suite('compliance over the PostgreSQL store', open);


  it('answers every one of eight defines of one queue at once with the one stored queue, announced once', async () => {
    const database = await createTestDatabase({ service: 'ops' });
    const sql = postgres(database.url, { max: 10, onnotice: () => undefined });
    try {
      await migrateOutreach(sql);
      const alice = await api(createPgComplianceStore(sql), principal(ALICE));
      for (let round = 1; round <= 40; round += 1) {
        const define = { name: `race-${round}`, version: 1, entityType: 'user' as const, workflow: 'standard' };
        const answers = await Promise.allSettled(Array.from({ length: 8 }, () => alice.compliance.inboxes.define(define)));
        const refused = answers.flatMap((a) => (a.status === 'rejected' ? [String((a.reason as Error).message)] : []));
        expect(refused, `round ${round}`).toEqual([]);
        const ids = new Set(answers.map((a) => (a as PromiseFulfilledResult<{ id: string }>).value.id));
        expect(ids.size, `round ${round}`).toBe(1);
      }
      const inboxes = await sql`SELECT id FROM ops.compliance_inboxes WHERE name LIKE 'race-%'`;
      expect(inboxes.length).toBe(40);
      const outbox = await sql<
        { k: string }[]
      >`SELECT idempotency_key AS k FROM ops.compliance_outbox WHERE idempotency_key LIKE 'compliance:queue:race-%'`;
      expect(outbox.length).toBe(40);
    } finally {
      await sql.end();
      await database.drop();
    }
  });
});
