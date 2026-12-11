import { describe, expect, it } from 'vitest';
import { marketActionPayloadHash } from '../../../../../services/svc-market/src/action-approval-consume';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { identityActionPayloadHash } from '../../../../../services/svc-identity/src/auth/privileged-dual-control';
import { AUTH_KEY_REMOVE_OLD_TARGET, AUTH_KEY_ROTATE_TARGET } from '../../../../../services/svc-identity/src/auth/auth-key-ring';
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

const ACADEMY_HASHES = new Map<string, string>([
  [
    'academy.ambassador.freeze {"userId":"9f8e7d6c-1111-4222-8333-444455556666","reason":"conduct complaint review"}',
    'sha256:f72da170d1ce22fb5f604e7bf2418259cd0b08e765a1fe47018d47acdb161127',
  ],
  [
    'academy.ambassador.unfreeze {"userId":"9f8e7d6c-1111-4222-8333-444455556666"}',
    'sha256:a42c67c92f016b89a8050ef201ff4432b8c22f8f3044ff92fb6ccc350c10ffb5',
  ],
  [
    'academy.ambassador.appoint {"userId":"9f8e7d6c-1111-4222-8333-444455556666"}',
    'sha256:83ddb154b75960080557fdf60fc61fbe118c26cf8b45961c4a4c2c64a60e3576',
  ],
  [
    'academy.residency.decide {"id":"5a3b9c10-1111-4222-8333-444455556666","decision":"accepted"}',
    'sha256:e43a13649245019c382887432eb8d7ada267cef1aac4d1243f9d7f3f0993a0c1',
  ],
  [
    'academy.residency.decide {"id":"5a3b9c10-1111-4222-8333-444455556666","decision":"rejected"}',
    'sha256:d6b3c1313d266835bfa7d5274994e7c5d9b3a4a5192c4877dacfa66aac55d552',
  ],
  [
    'academy.cert.revoke {"publicId":"0123456789abcdef0123456789abcdef","reason":"TEST issued in error, revoke it"}',
    'sha256:5c6d96be011ca9e9fcc318373c758c0eff3405d4ab1b678175d0c52ee1afa3b6',
  ],
  [
    'academy.cert.exception {"userId":"9f8e7d6c-1111-4222-8333-444455556666","certId":"foundations-v1","reason":"TEST issued in error, revoke it"}',
    'sha256:c94f273d8152b20b949d0f4bfbf667131516e1b1dc1911b29d9f795be81e9aed',
  ],
]);
function academyActionPayloadHash(actionType: string, fields: Record<string, string>): string {
  const key = `${actionType} ${JSON.stringify(fields)}`;
  const hash = ACADEMY_HASHES.get(key);
  if (!hash) throw new Error(`no pinned svc-academy hash for ${key}: add it here and in crates/svc-academy/tests/approval_hash.rs`);
  return hash;
}


describe('payload hash equals the owning service’s own function', () => {
  it('academy certificate revoke and exception (J-academy-17 #5 #6): the hash svc-academy consumes, the reason inside it', () => {
    const publicId = '0123456789abcdef0123456789abcdef';
    const userId = '9f8e7d6c-1111-4222-8333-444455556666';
    const reason = 'TEST issued in error, revoke it';
    expect(payloadHashFor({ kind: 'academy.cert.revoke', publicId, reason })).toBe(
      academyActionPayloadHash('academy.cert.revoke', { publicId, reason }),
    );
    expect(payloadHashFor({ kind: 'academy.cert.revoke', publicId, reason })).not.toBe(
      payloadHashFor({ kind: 'academy.cert.revoke', publicId, reason: `${reason}!` }),
    );
    expect(payloadHashFor({ kind: 'academy.cert.exception', userId, certId: 'foundations-v1', reason })).toBe(
      academyActionPayloadHash('academy.cert.exception', { userId, certId: 'foundations-v1', reason }),
    );
    for (const kind of ['academy.cert.revoke', 'academy.cert.exception'] as const) {
      const request = kind === 'academy.cert.revoke' ? { kind, publicId, reason } : { kind, userId, certId: 'foundations-v1', reason };
      expect(proposeInputFor(request)).toMatchObject({
        actionType: kind,
        targetService: 'svc-academy',
        targetId: kind,
        expectedVersion: '1',
        policyVersion: 'v1',
      });
    }
  });
});

describe('card freeze and listing takedown hashes equal the services’ own functions', () => {
  const cardId = '9f8e7d6c-1111-4222-8333-444455556666';
  const listingId = '5a3b9c10-1111-4222-8333-444455556666';
  it('bank.ops.setCardStatus binds the card and the status, with fields sorted under `fields`; the reason is not in it', () => {
    for (const status of ['frozen', 'active'] as const) {
      expect(payloadHashFor({ kind: 'bank.card.status', cardId, status, reason: 'owner reported the card stolen' })).toBe(
        bankActionPayloadHash('bank.ops.setCardStatus', { cardId, status }),
      );
    }
    expect(payloadHashFor({ kind: 'bank.card.status', cardId, status: 'frozen', reason: 'owner reported the card stolen' })).toBe(
      payloadHashFor({ kind: 'bank.card.status', cardId, status: 'frozen', reason: 'a different reason entirely' }),
    );
    expect(payloadHashFor({ kind: 'bank.card.status', cardId, status: 'frozen', reason: 'owner reported the card stolen' })).not.toBe(
      payloadHashFor({ kind: 'bank.card.status', cardId, status: 'active', reason: 'owner reported the card stolen' }),
    );
  });
  it('bank.ops.requestCardProgrammeFunding binds the kind, amount and threshold as svc-bank consumes them; the reason is not in it (J-bank-26 #6)', () => {
    const fund = {
      kind: 'bank.card.funding',
      fundingKind: 'fund',
      amount: '1000',
      threshold: '',
      reason: 'TEST top up for the month',
    } as const;
    expect(payloadHashFor(fund)).toBe(
      bankActionPayloadHash('bank.ops.requestCardProgrammeFunding', { kind: 'fund', amount: '1000', threshold: '' }),
    );
    expect(payloadHashFor({ ...fund, reason: 'a different reason entirely' })).toBe(payloadHashFor(fund));
    expect(payloadHashFor({ ...fund, amount: '1001' })).not.toBe(payloadHashFor(fund));
    expect(payloadHashFor({ ...fund, fundingKind: 'defund' })).not.toBe(payloadHashFor(fund));
    const reload = { ...fund, fundingKind: 'auto_reload', threshold: '500' } as const;
    expect(payloadHashFor(reload)).toBe(
      bankActionPayloadHash('bank.ops.requestCardProgrammeFunding', { kind: 'auto_reload', amount: '1000', threshold: '500' }),
    );
    expect(proposeInputFor(fund)).toMatchObject({
      actionType: 'bank.ops.requestCardProgrammeFunding',
      targetService: 'svc-bank',
      targetId: 'bank.ops.requestCardProgrammeFunding',
    });
  });
  it('market.takedown binds the listing AND the reason, so a changed reason is a different request', () => {
    expect(payloadHashFor({ kind: 'market.listing.takedown', listingId, reason: 'sells a forbidden product' })).toBe(
      marketActionPayloadHash('market.takedown', { listingId, reason: 'sells a forbidden product' }),
    );
    expect(payloadHashFor({ kind: 'market.listing.takedown', listingId, reason: 'sells a forbidden product' })).not.toBe(
      payloadHashFor({ kind: 'market.listing.takedown', listingId, reason: 'sells a forbidden product!' }),
    );
  });
  it('are proposed against the target each service consumes: svc-bank by verb, svc-market by listing id', () => {
    expect(proposeInputFor({ kind: 'bank.card.status', cardId, status: 'frozen', reason: 'owner reported the card stolen' })).toMatchObject(
      {
        actionType: 'bank.ops.setCardStatus',
        targetService: 'svc-bank',
        targetId: 'bank.ops.setCardStatus',
        expectedVersion: '1',
        policyVersion: 'v1',
      },
    );
    expect(proposeInputFor({ kind: 'market.listing.takedown', listingId, reason: 'sells a forbidden product' })).toMatchObject({
      actionType: 'market.takedown',
      targetService: 'svc-market',
      targetId: listingId,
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







