import { describe, expect, it } from 'vitest';
import { identityActionPayloadHash } from '../../../../../services/svc-identity/src/auth/privileged-dual-control';
import { AUTH_KEY_REMOVE_OLD_TARGET, AUTH_KEY_ROTATE_TARGET } from '../../../../../services/svc-identity/src/auth/auth-key-ring';
import { disputeResolvePayloadHash } from '../../../../../services/svc-p2p/src/action-approval-consume';
import { payloadHashFor, proposeInputFor } from './approval-hash';

describe('payload hash equals the owning service’s own function', () => {
  // Catches: an approval of a P2P ruling that svc-p2p cannot consume, or that also fits the other winner.
  it('p2p dispute ruling: the hash svc-p2p consumes, bound to this dispute, winner and reason', () => {
    const request = {
      kind: 'p2p.dispute.resolve',
      tradeId: '9f8e7d6c-1111-4222-8333-444455556666',
      disputeId: '5a3b9c10-1111-4222-8333-444455556666',
      resolution: 'release',
      reason: 'TEST the bank receipt matches',
    } as const;
    const note = request.reason;
    expect(payloadHashFor(request)).toBe(disputeResolvePayloadHash({ disputeId: request.disputeId, winner: 'buyer', note }));
    expect(payloadHashFor({ ...request, resolution: 'refund' })).toBe(
      disputeResolvePayloadHash({ disputeId: request.disputeId, winner: 'seller', note }),
    );
    expect(proposeInputFor(request)).toMatchObject({
      actionType: 'p2p.dispute_resolve',
      targetService: 'svc-p2p',
      targetId: request.disputeId,
      expectedVersion: '1',
    });
  });
});

describe('identity signing-key changes', () => {
  it('hash equals identity’s own function and is proposed against the target identity consumes', () => {
    expect(payloadHashFor({ kind: 'identity.auth_key.rotate', keyId: 'k2' })).toBe(
      identityActionPayloadHash(AUTH_KEY_ROTATE_TARGET, { keyId: 'k2' }),
    );
    expect(payloadHashFor({ kind: 'identity.auth_key.remove_old', keyIds: 'k1,legacy' })).toBe(
      identityActionPayloadHash(AUTH_KEY_REMOVE_OLD_TARGET, { keyIds: 'k1,legacy' }),
    );
    expect(proposeInputFor({ kind: 'identity.auth_key.rotate', keyId: 'k2' })).toMatchObject({
      actionType: AUTH_KEY_ROTATE_TARGET,
      targetService: 'svc-identity',
      targetId: AUTH_KEY_ROTATE_TARGET,
      expectedVersion: '1',
    });
    expect(proposeInputFor({ kind: 'identity.auth_key.remove_old', keyIds: 'legacy' })).toMatchObject({
      actionType: AUTH_KEY_REMOVE_OLD_TARGET,
      targetId: AUTH_KEY_REMOVE_OLD_TARGET,
    });
  });
});
