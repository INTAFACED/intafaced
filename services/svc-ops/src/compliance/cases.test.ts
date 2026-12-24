import { describe, expect, it } from 'vitest';
import postgres from 'postgres';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { createTestDatabase } from '@intafaced/db';
import { migrateOutreach } from '../db/migrate.js';
import { createOpsRouter } from '../router.js';
import { createMemoryComplianceStore, createPgComplianceStore, type ComplianceStore } from './store.js';

const SECRET = 'a-ops-mount-test-edge-secret-long-enough';
const ALICE = '11111111-1111-4111-8111-111111111111';
const BOB = '33333333-3333-4333-8333-333333333333';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-ops' });

function principal(userId: string, overrides: Partial<Principal> = {}): Principal {
  return {
    sub: userId,
    userId,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['admin:compliance', 'admin:write'],
    tier: 'none',
    mfa: true,
    expiresAt: new Date('2099-01-01T00:00:00Z'),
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
  return createOpsRouter(undefined, { now: () => NOW, ...(store ? { compliance: store } : {}) }).createCaller(await signed(p));
}

const at = (n: number) => new Date(Date.UTC(2026, 9, 1, 0, 0, n)).toISOString();

function suite(name: string, open: () => Promise<{ store: ComplianceStore; close: () => Promise<void> }>) {
  describe(name, () => {
    const withStore = async (run: (store: ComplianceStore) => Promise<void>) => {
      const { store, close } = await open();
      try {
        await run(store);
      } finally {
        await close();
      }
    };

    it('shows an operator only the inboxes they belong to, and the access panel names the owner of the rest', () =>
      withStore(async (store) => {
        const alice = await api(store, principal(ALICE));
        const one = await alice.compliance.inboxes.define({
          name: 'screening',
          version: 1,
          entityType: 'user',
          workflow: 'standard',
          members: [BOB],
        });
        const two = await alice.compliance.inboxes.define({
          name: 'kyc',
          version: 1,
          entityType: 'user',
          workflow: 'standard',
          members: [BOB],
        });
        const three = await alice.compliance.inboxes.define({ name: 'secret', version: 1, entityType: 'user', workflow: 'standard' });
        const bob = await api(store, principal(BOB));
        const listed = await bob.compliance.inboxes.list();
        expect(listed.inboxes.map((e) => e.inbox.id).sort()).toEqual([one.id, two.id].sort());
        expect(JSON.stringify(listed)).not.toContain(BOB + '"]');
        await expect(bob.compliance.cases.list({ inboxId: three.id, limit: 5 })).rejects.toMatchObject({
          code: 'FORBIDDEN',
          message: expect.stringContaining(`compliance.inbox_forbidden`),
        });
        await expect(bob.compliance.cases.list({ inboxId: three.id, limit: 5 })).rejects.toMatchObject({
          message: expect.stringContaining(ALICE),
        });
        expect(await bob.compliance.inboxes.access({ inboxId: three.id })).toMatchObject({ owner: ALICE, member: false });
      }));

    it('needs a second factor to define a queue', () =>
      withStore(async (store) => {
        const noMfa = await api(store, principal(ALICE, { mfa: false }));
        await expect(
          noMfa.compliance.inboxes.define({ name: 'q', version: 1, entityType: 'user', workflow: 'standard' }),
        ).rejects.toMatchObject({
          code: 'FORBIDDEN',
        });
        const reader = await api(store, principal(ALICE, { scopes: ['admin:read'] }));
        await expect(reader.compliance.inboxes.list()).rejects.toMatchObject({ code: 'FORBIDDEN' });
      }));

    it('does not let a non-member open into an inbox, or read a case in another inbox through a replay', () =>
      withStore(async (store) => {
        const alice = await api(store, principal(ALICE));
        const y = await alice.compliance.inboxes.define({ name: 'y', version: 1, entityType: 'user', workflow: 'standard' });
        const x = await alice.compliance.inboxes.define({
          name: 'x',
          version: 1,
          entityType: 'user',
          workflow: 'standard',
          members: [BOB],
        });
        await alice.compliance.cases.open({ id: 'case-y', inboxId: y.id, kind: 'manual', subjectId: 'u1', openedAt: at(1) });
        const bob = await api(store, principal(BOB));
        await expect(bob.compliance.cases.open({ id: 'case-y', inboxId: y.id, kind: 'manual', subjectId: 'u1' })).rejects.toMatchObject({
          code: 'FORBIDDEN',
        });
        await expect(bob.compliance.cases.open({ id: 'case-y', inboxId: x.id, kind: 'manual', subjectId: 'u1' })).rejects.toMatchObject({
          code: 'CONFLICT',
          message: expect.stringContaining('compliance.case_already_open'),
        });
      }));
  });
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

  it('keeps cases across a restart, writes the case event and the outbox row, and never edits the event log', async () => {
    const database = await createTestDatabase({ service: 'ops' });
    const sql = postgres(database.url, { max: 4, onnotice: () => undefined });
    try {
      await migrateOutreach(sql);
      const alice = await api(createPgComplianceStore(sql), principal(ALICE));
      const inbox = await alice.compliance.inboxes.define({ name: 'screening', version: 1, entityType: 'user', workflow: 'standard' });
      const opened = await alice.compliance.cases.open({
        id: 'case-1',
        inboxId: inbox.id,
        kind: 'manual',
        subjectId: 'u1',
        openedAt: at(1),
      });
      await Promise.all(
        [1, 2, 3].map(() =>
          alice.compliance.cases.open({ id: 'case-1', inboxId: inbox.id, kind: 'manual', subjectId: 'u1', openedAt: at(1) }),
        ),
      );
      const restarted = await api(createPgComplianceStore(sql), principal(ALICE));
      expect(await restarted.compliance.cases.getById({ id: 'case-1' })).toEqual(opened.case);
      const events = await sql`SELECT action FROM ops.compliance_case_events WHERE case_id='case-1'`;
      expect(events.map((e) => e.action)).toEqual(['opened']);
      const outbox = await sql`SELECT event, idempotency_key FROM ops.compliance_outbox ORDER BY id`;
      expect(outbox.map((o) => o.idempotency_key)).toEqual(['compliance:queue:screening:1', 'compliance:case:case-1']);
      await expect(sql`UPDATE ops.compliance_case_events SET actor='x'`).rejects.toThrow(/compliance_case_event_immutable/);
    } finally {
      await sql.end();
      await database.drop();
    }
  });
});
