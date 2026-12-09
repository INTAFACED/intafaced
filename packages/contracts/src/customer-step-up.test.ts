import { describe, expect, it } from 'vitest';
import { bindCustomerStepUp, customerStepUpPayloadHash } from './customer-step-up.js';

const ACTOR = 'user-1';

describe('customer step-up binding', () => {
  it('binds a governance role change to its account, role and revision, and a revoke to the empty role (J-more-catalogue-10 #6)', () => {
    const scope = 'token.step_up.governance.setRole';
    for (const fields of [
      { userId: 'acct-1', role: 'moderator', expectedRevision: '0' },
      { userId: 'acct-1', role: '', expectedRevision: '1' },
    ]) {
      const bound = bindCustomerStepUp(ACTOR, { scope, purpose: 'governance.setRole', target: fields.userId, fields });
      expect(bound).toMatchObject({ ok: true, scope, target: fields.userId });
      expect(bound.ok && bound.payloadHash).toBe(customerStepUpPayloadHash(scope, { ...fields, actor: ACTOR }));
    }
    const fields = { userId: 'acct-1', role: 'moderator', expectedRevision: '0' };
    expect(bindCustomerStepUp(ACTOR, { scope, purpose: 'governance.setRole', target: 'acct-2', fields }).ok).toBe(false);
    // Only bytes svc-token rebuilds are bound: one of its roles, its revision as a plain number, its account id shape.
    for (const over of [
      { role: 'Moderator' },
      { role: 'moderator ' },
      { role: 'owner' },
      { expectedRevision: '00' },
      { expectedRevision: '-1' },
      { expectedRevision: ' 1' },
      { expectedRevision: '' },
      { userId: 'acct 1' },
      { userId: '' },
    ]) {
      const sent = { ...fields, ...over };
      const bound = bindCustomerStepUp(ACTOR, { scope, purpose: 'governance.setRole', target: sent.userId, fields: sent });
      expect(bound.ok, JSON.stringify(over)).toBe(false);
    }
    expect(bindCustomerStepUp(ACTOR, { scope, purpose: 'governance.setRole', target: '', fields: { ...fields, userId: '' } }).ok).toBe(
      false,
    );
  });

  it('binds a copy close-all to its follow and request (J-copy-bots-otc-03 #4)', () => {
    const fields = { followId: 'f-5a5a5a5a-0000-5000-8000-000000000001', requestId: 'req-1' };
    const scope = 'trade.step_up.copy.flatten';
    const bound = bindCustomerStepUp(ACTOR, { scope, purpose: 'copy.flatten', target: fields.followId, fields });
    expect(bound).toMatchObject({ ok: true, scope, target: fields.followId });
    expect(bound.ok && bound.payloadHash).toBe(customerStepUpPayloadHash(scope, { ...fields, actor: ACTOR }));
    for (const over of [{ followId: '' }, { requestId: '' }]) {
      const sent = { ...fields, ...over };
      expect(bindCustomerStepUp(ACTOR, { scope, purpose: 'copy.flatten', target: sent.followId, fields: sent }).ok).toBe(false);
    }
    expect(
      bindCustomerStepUp(ACTOR, { scope, purpose: 'copy.flatten', target: 'another-follow', fields }).ok,
      'the target must be the follow the fields name',
    ).toBe(false);
  });

  it('binds an agent account to its id, venue account, asset, cap and first funding (J-agents-21 #3)', () => {
    const fields = {
      accountId: '5a5a5a5a-0000-4000-8000-000000000021',
      owner: '0x' + 'ab'.repeat(20),
      asset: 'USDC',
      cap: '200',
      fund: '150',
    };
    const scope = 'trade.step_up.venue.agentAccount';
    const bound = bindCustomerStepUp(ACTOR, {
      scope,
      purpose: 'venue.agentAccount',
      target: fields.accountId,
      amount: fields.fund,
      fields,
    });
    expect(bound).toMatchObject({ ok: true, scope, target: fields.accountId });
    expect(bound.ok && bound.payloadHash).toBe(customerStepUpPayloadHash(scope, { ...fields, actor: ACTOR }));
    for (const over of [{ accountId: 'not-a-uuid' }, { owner: '0xABC' }, { cap: '' }, { fund: '1.2.3' }]) {
      const sent = { ...fields, ...over };
      expect(
        bindCustomerStepUp(ACTOR, { scope, purpose: 'venue.agentAccount', target: sent.accountId, amount: sent.fund, fields: sent }).ok,
        JSON.stringify(over),
      ).toBe(false);
    }
  });

  it('binds an agent key connection to the key and the agent account, with no amount (J-agents-21 #6)', () => {
    const fields = { keyId: '5a5a5a5a-0000-4000-8000-000000000061', accountId: '5a5a5a5a-0000-4000-8000-000000000021' };
    const scope = 'trade.step_up.venue.agentConnect';
    const bound = bindCustomerStepUp(ACTOR, { scope, purpose: 'venue.agentConnect', target: fields.keyId, fields });
    expect(bound).toMatchObject({ ok: true, scope, target: fields.keyId });
    expect(bound.ok && bound.payloadHash).toBe(customerStepUpPayloadHash(scope, { ...fields, actor: ACTOR }));
    for (const over of [{ keyId: 'not-a-uuid' }, { accountId: '' }]) {
      const sent = { ...fields, ...over };
      expect(
        bindCustomerStepUp(ACTOR, { scope, purpose: 'venue.agentConnect', target: sent.keyId, fields: sent }).ok,
        JSON.stringify(over),
      ).toBe(false);
    }
    // The account door's own fields never bind here.
    expect(bindCustomerStepUp(ACTOR, { scope, purpose: 'venue.agentAccount', target: fields.keyId, fields }).ok).toBe(false);
  });

  it('binds passkey_add (named or unnamed), passkey_remove and totp_add', () => {
    const unnamed = bindCustomerStepUp(ACTOR, {
      scope: 'identity.step_up.passkey_add',
      purpose: 'account.passkey.add',
      target: 'req-1',
      fields: { label: '', clientRequestId: 'req-1' },
    });
    expect(unnamed.ok).toBe(true);
    const named = bindCustomerStepUp(ACTOR, {
      scope: 'identity.step_up.passkey_add',
      purpose: 'account.passkey.add',
      target: 'req-1',
      fields: { label: 'Laptop', clientRequestId: 'req-1' },
    });
    expect(named.ok).toBe(true);
    if (unnamed.ok && named.ok) expect(unnamed.payloadHash).not.toBe(named.payloadHash);

    const remove = bindCustomerStepUp(ACTOR, {
      scope: 'identity.step_up.passkey_remove',
      purpose: 'account.passkey.remove',
      target: 'cred-1',
      fields: { credentialId: 'cred-1', clientRequestId: 'req-2' },
    });
    expect(remove.ok).toBe(true);

    const totpAdd = bindCustomerStepUp(ACTOR, {
      scope: 'identity.step_up.totp_add',
      purpose: 'account.totp.add',
      target: 'req-3',
      fields: { clientRequestId: 'req-3' },
    });
    expect(totpAdd.ok).toBe(true);
    if (totpAdd.ok) {
      expect(totpAdd.payloadHash).toBe(customerStepUpPayloadHash('identity.step_up.totp_add', { actor: ACTOR, clientRequestId: 'req-3' }));
    }
  });

  it('binds a receiving wallet save to the business, network family and extended public key', () => {
    const fields = {
      merchantId: '11111111-1111-4111-8111-111111111111',
      family: 'evm',
      extendedPublicKey: 'xpub6DQtdq8yBjiNZxNyghkDYJLTtV4zCreP6KWyugmbRwxQ5444xkbsMmrkgj5UoR1x7T7VWcsdnF3wgiGUJ2XWQ8VDcpVZJp52RZsrMRNVACi',
    };
    const bound = bindCustomerStepUp(ACTOR, {
      scope: 'pay.step_up.receivingWallet.save',
      purpose: 'receivingWallet.save',
      target: fields.extendedPublicKey,
      fields,
    });
    expect(bound).toMatchObject({
      ok: true,
      scope: 'pay.step_up.receivingWallet.save',
      target: fields.extendedPublicKey,
      payloadHash: customerStepUpPayloadHash('pay.step_up.receivingWallet.save', { actor: ACTOR, ...fields }),
    });
    expect(
      bindCustomerStepUp(ACTOR, {
        scope: 'pay.step_up.receivingWallet.save',
        purpose: 'receivingWallet.save',
        target: 'xpub-different',
        fields,
      }),
    ).toEqual({ ok: false, code: 'step_up.target' });
    expect(
      bindCustomerStepUp(ACTOR, {
        scope: 'pay.step_up.receivingWallet.save',
        purpose: 'payoutDestination.set',
        target: fields.extendedPublicKey,
        fields,
      }),
    ).toEqual({ ok: false, code: 'step_up.purpose' });
  });
});
