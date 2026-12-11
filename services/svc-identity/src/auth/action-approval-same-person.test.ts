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
