import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts';
import { OpsService } from '../ops-service.js';
import { createOpsRouter } from '../router.js';
import { createMemoryComplianceStore } from './store.js';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const SECRET = 'a-ops-mount-test-edge-secret-long-enough';
const ALICE = '11111111-1111-4111-8111-111111111111';
const NOW = '2026-10-20T12:00:00.000Z';
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-ops' });

async function signed() {
  const raw = encodePrincipal({
    sub: ALICE,
    userId: ALICE,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['admin:compliance', 'admin:write'],
    tier: 'none',
    mfa: true,
    expiresAt: new Date(TEST_NOW_MS + 60_000),
  } as Principal);
  return edgeContext({
    headers: {
      'x-intafaced-principal': raw,
      'x-intafaced-principal-sig': signPrincipalHeader(raw, SECRET, 'DE'),
      'x-intafaced-region': 'DE',
    },
    id: 'req-signed',
  });
}

describe('compliance inbox openCount invariant', () => {
  it('matches compliance.cases.list total when the inbox defines a filter', async () => {
    const caller = createOpsRouter(new OpsService(), undefined, {
      now: () => NOW,
      compliance: createMemoryComplianceStore(),
    }).createCaller(await signed());

    const inbox = await caller.compliance.inboxes.define({
      name: 'sanctions-only',
      version: 1,
      entityType: 'user',
      workflow: 'standard',
      filter: { tags: ['sanctions'] },
    });

    await caller.compliance.cases.open({
      id: 'case-1',
      inboxId: inbox.id,
      kind: 'screening_hit',
      subjectId: 'u1',
      tags: ['sanctions'],
      openedAt: '2026-10-20T10:00:00.000Z',
    });
    await caller.compliance.cases.open({
      id: 'case-2',
      inboxId: inbox.id,
      kind: 'screening_hit',
      subjectId: 'u2',
      tags: ['kyc'],
      openedAt: '2026-10-20T11:00:00.000Z',
    });

    const cases = await caller.compliance.cases.list({ inboxId: inbox.id, limit: 50 });
    const listed = await caller.compliance.inboxes.list();

    expect(cases.total).toBe(1);
    expect(listed.inboxes[0]?.openCount).toBe(cases.total);
  });
});
