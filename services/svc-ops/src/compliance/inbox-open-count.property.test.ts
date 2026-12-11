import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { Principal } from '@intafaced/auth';
import {
  createEdgeContext,
  encodePrincipal,
  signPrincipalHeader,
  type ComplianceCase,
  type ComplianceInboxFilter,
} from '@intafaced/contracts';
import { OpsService } from '../ops-service.js';
import { createOpsRouter } from '../router.js';
import { createMemoryComplianceStore, type ComplianceStore } from './store.js';

// One figure, two screens: an inbox's openCount on the inbox list is the same number as the case list's total for that
// inbox, whatever the inbox's own filter and whatever state its cases are in.

const SECRET = 'a-ops-mount-test-edge-secret-long-enough';
const OPERATOR = '11111111-1111-4111-8111-111111111111';
const NOW = '2026-10-20T12:00:00.000Z';
const TIMES = ['2026-10-19T08:00:00.000Z', '2026-10-20T09:00:00.000Z', '2026-10-20T11:00:00.000Z', '2026-10-21T10:00:00.000Z'];
const TAGS = ['sanctions', 'kyc', 'pep'];
const ASSIGNEES = ['op-a', 'op-b'];
const edgeContext = createEdgeContext({ secret: SECRET, serviceName: 'svc-ops' });

function signed() {
  const raw = encodePrincipal({
    sub: OPERATOR,
    userId: OPERATOR,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['admin:compliance', 'admin:write'],
    tier: 'none',
    mfa: true,
    expiresAt: new Date(Date.now() + 60_000),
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

const filter: fc.Arbitrary<ComplianceInboxFilter> = fc.record(
  {
    assignee: fc.constantFrom(...ASSIGNEES),
    closedOnly: fc.boolean(),
    unassignedOnly: fc.boolean(),
    includeSnoozed: fc.boolean(),
    reviewLevels: fc.subarray(['green', 'yellow', 'red'] as const, { minLength: 1 }),
    tags: fc.subarray(TAGS, { minLength: 1 }),
    createdFrom: fc.constantFrom(...TIMES),
    createdTo: fc.constantFrom(...TIMES),
  },
  { requiredKeys: [] },
);

const caseState = fc.record({
  inbox: fc.nat(),
  status: fc.constantFrom('pending', 'pending', 'cleared', 'rejected', 'partner_cleared') as fc.Arbitrary<ComplianceCase['status']>,
  reviewLevel: fc.constantFrom(null, 'green', 'yellow', 'red') as fc.Arbitrary<ComplianceCase['reviewLevel']>,
  assignee: fc.constantFrom(null, ...ASSIGNEES),
  tags: fc.subarray(TAGS),
  snoozedUntil: fc.constantFrom(null, '2026-10-20T06:00:00.000Z', '2026-10-22T06:00:00.000Z'),
  createdAt: fc.constantFrom(...TIMES),
});

describe('compliance inbox openCount, as a property', () => {
  // Catches: an inbox's openCount computed with a different filter than the case list it opens (the inbox says 3 open,
  // the list shows 2); the example cases check a few fixed filters and miss the filter and case mixes a property
  // generates.
  it("equals compliance.cases.list's total for every inbox, whatever its filter and its cases", async () => {
    // One router for the whole run (building it is the slow part); each case of the property gets a fresh store behind it.
    let store: ComplianceStore = createMemoryComplianceStore();
    const current = new Proxy({} as ComplianceStore, { get: (_, key) => store[key as keyof ComplianceStore] });
    const caller = createOpsRouter(new OpsService(), undefined, { now: () => NOW, compliance: current }).createCaller(await signed());
    await fc.assert(
      fc.asyncProperty(
        fc.array(filter, { minLength: 1, maxLength: 3 }),
        fc.array(caseState, { maxLength: 12 }),
        async (filters, states) => {
          store = createMemoryComplianceStore();
          const inboxes = [];
          for (const [i, f] of filters.entries()) {
            inboxes.push(
              await caller.compliance.inboxes.define({
                name: `inbox-${i}`,
                version: 1,
                entityType: 'user',
                workflow: 'standard',
                filter: f,
              }),
            );
          }
          for (const [i, s] of states.entries()) {
            const inbox = inboxes[s.inbox % inboxes.length]!;
            await store.openCase(
              {
                id: `case-${i}`,
                name: `case ${i}`,
                kind: 'screening_hit',
                type: 'alert',
                subjectId: `u${i}`,
                entityType: 'user',
                inboxId: inbox.id,
                status: s.status,
                reviewLevel: s.reviewLevel,
                assignee: s.assignee,
                tags: s.tags,
                snoozedUntil: s.snoozedUntil,
                dueAt: null,
                createdAt: s.createdAt,
                updatedAt: s.createdAt,
              },
              OPERATOR,
            );
          }

          const listed = await caller.compliance.inboxes.list();
          expect(listed.inboxes).toHaveLength(inboxes.length);
          for (const entry of listed.inboxes) {
            const cases = await caller.compliance.cases.list({ inboxId: entry.inbox.id, limit: 50 });
            expect(entry.openCount).toBe(cases.total);
          }
        },
      ),
      { includeErrorInReport: true },
    );
  });
});
