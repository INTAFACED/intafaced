/**
 * Unit card — same-person money-out step-up approvals (ADR 2026-10-14-money-out-step-up)
 *
 * 1. Promise: a user who proved a fresh factor can create ONE approval for their own
 *    intent; only that user, in that session, can consume it, once, within five minutes,
 *    for exactly the hash they approved.
 * 2. Break: reusing the four-eyes row would either refuse (same_person) or, if relaxed
 *    globally, let anyone approve their own four-eyes action.
 * 3. Done bar: same-person rows are born APPROVED and consume once; wrong user, wrong
 *    session, no principal, hash mismatch, expiry and reuse all refuse; four-eyes types
 *    still refuse `same_person` on approve; the two kinds cannot pass as each other.
 * 4. Class M
 * 5. Paths: services/svc-identity/src/auth/action-approval-service.ts, action-approval-store.ts
 * 6. RED before: no createSamePerson and no kind on the row
 */
import { describe, expect, it } from 'vitest';
import { SAME_PERSON_ACTION_TYPES } from '@intafaced/contracts';
import { staticFounderDirectory } from './action-approval-audience.js';
import { ActionApprovalService } from './action-approval-service.js';
import { MemoryActionApprovalStore } from './action-approval-store.js';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const S1 = '11111111-1111-4111-8111-111111111111';
const HASH = `sha256:${'a'.repeat(64)}`;

function svc(now = new Date('2026-10-14T12:00:00.000Z')) {
  let clock = now;
  const service = new ActionApprovalService(
    new MemoryActionApprovalStore(),
    { ttlSeconds: 60, founders: staticFounderDirectory([A, B]) },
    () => clock,
  );
  return {
    service,
    advance(ms: number) {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

describe('same-person step-up approval', () => {
  it('only issues the listed non-security same-person types, and four-eyes propose refuses all of them', async () => {
    const { service } = svc();
    await expect(
      service.createSamePerson({ userId: A, sessionId: S1 }, { actionType: 'ledger.freeze', payloadHash: HASH }),
    ).rejects.toMatchObject({ code: 'action_approval.type_not_same_person' });
    const securityTypes = SAME_PERSON_ACTION_TYPES.filter((t) => t.startsWith('identity.step_up.'));
    expect(securityTypes).toContain('identity.step_up.passkey_remove');
    for (const actionType of securityTypes) {
      await expect(service.createSamePerson({ userId: A, sessionId: S1 }, { actionType, payloadHash: HASH })).rejects.toMatchObject({
        code: 'action_approval.type_not_same_person',
      });
    }
    for (const actionType of SAME_PERSON_ACTION_TYPES) {
      await expect(
        service.propose(A, {
          actionType,
          targetService: 'svc-bank',
          targetId: actionType,
          expectedVersion: '1',
          payloadHash: HASH,
          policyVersion: 'v1',
        }),
      ).rejects.toMatchObject({ code: 'action_approval.type_not_four_eyes' });
    }
  });
});
