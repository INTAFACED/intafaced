import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { identityActionPayloadHash } from '../../../../../services/svc-identity/src/auth/privileged-dual-control';
import { AUTH_KEY_REMOVE_OLD_TARGET, AUTH_KEY_ROTATE_TARGET } from '../../../../../services/svc-identity/src/auth/auth-key-ring';
import { disputeResolvePayloadHash } from '../../../../../services/svc-p2p/src/action-approval-consume';
import { payloadHashFor, proposeInputFor } from './approval-hash';

const bankBinds: { hashes: { actionType: string; fields: Record<string, string>; payloadHash: string }[] } = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../../../../crates/svc-bank/tests/fixtures/ops-approval.golden.json', import.meta.url)), 'utf8'),
);
function bankActionPayloadHash(actionType: string, fields: Record<string, string>): string {
  const same = (a: Record<string, string>, b: Record<string, string>) =>
    Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v);
  const found = bankBinds.hashes.find((h) => h.actionType === actionType && same(h.fields, fields));
  if (!found)
    throw new Error(`no svc-bank hash for ${actionType} ${JSON.stringify(fields)}: add it to crates/svc-bank/tests/ops_approval_golden.rs`);
  return found.payloadHash;
}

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

describe('card freeze hashes equal svc-bank’s own function', () => {
  // Catches: an approved freeze of a stolen card that svc-bank refuses, because the console hashed it another way.
  it('bank.ops.setCardStatus binds the card and its new status as svc-bank consumes them; the reason is not in it', () => {
    const cardId = '9f8e7d6c-1111-4222-8333-444455556666';
    const freeze = { kind: 'bank.card.status', cardId, status: 'frozen', reason: 'TEST the card was stolen' } as const;
    expect(payloadHashFor(freeze)).toBe(bankActionPayloadHash('bank.ops.setCardStatus', { cardId, status: 'frozen' }));
    expect(payloadHashFor({ ...freeze, status: 'active' })).toBe(
      bankActionPayloadHash('bank.ops.setCardStatus', { cardId, status: 'active' }),
    );
    expect(payloadHashFor({ ...freeze, reason: 'a different reason entirely' })).toBe(payloadHashFor(freeze));
    expect(payloadHashFor({ ...freeze, cardId: '5a3b9c10-1111-4222-8333-444455556666' })).not.toBe(payloadHashFor(freeze));
    expect(proposeInputFor(freeze)).toMatchObject({ actionType: 'bank.ops.setCardStatus', targetService: 'svc-bank' });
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
