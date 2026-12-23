import { describe, expect, it } from 'vitest';
import { SAME_PERSON_ACTION_TYPES } from './action-approval.js';
import { ownAgentLimitsStepUpFields } from './agent-limits-step-up.js';
import { p2pInstrumentDetailsDigest } from './p2p-rule-class.js';
import { CUSTOMER_STEP_UP_DOORS, bindCustomerStepUp, canonicalPayrollLines, customerStepUpPayloadHash } from './customer-step-up.js';

const ACTOR = 'user-1';

describe('customer step-up binding', () => {
  it('covers every same-person scope once, including withdrawals', () => {
    expect(CUSTOMER_STEP_UP_DOORS.map((door) => door.scope).sort()).toEqual([...SAME_PERSON_ACTION_TYPES].sort());
  });

  it('hashes the transfer the way the bank door recomputes it', () => {
    const fields = {
      actor: 'user-1',
      amount: '10.50',
      assetId: 'USDT',
      fromSpaceId: 'space-from',
      toUserId: 'user-2',
      transferId: 'transfer-1',
    };
    expect(customerStepUpPayloadHash('bank.step_up.transfers.toUser', fields)).toBe(
      'sha256:ed94a0f0e49b1c63f030f1b90ba43575e859339a9ce3e63783f546024d22d406',
    );
  });

  // The same hash stands in crates/svc-agents/src/own/confirm.rs, which works it out again when the change arrives.
  it('binds a looser limit of an agent to the values that stand and the new ones, the way svc-agents recomputes it', () => {
    const scope = 'agents.step_up.own.limits';
    const actor = '11111111-1111-4111-8111-111111111111';
    const agentId = '0a1b2c3d-0000-4000-8000-abcdef012345';
    const fields = ownAgentLimitsStepUpFields(
      agentId,
      { perSessionCap: '10', perCall: '0.012', perSession: '0.5', perPeriod: '5', hardLimit: null },
      { perCall: '0.01', perSession: '0.5', perPeriod: '7.5' },
    );
    const bound = bindCustomerStepUp(actor, { scope, purpose: 'own.limits', target: agentId, fields });
    expect(bound).toMatchObject({
      ok: true,
      scope,
      target: agentId,
      payloadHash: 'sha256:98d57f09a3e883a6e43bffc2b690893f31c7dd3e9462b087f0688e94e8d4d536',
    });
    const first = ownAgentLimitsStepUpFields(agentId, {}, { perCall: '1', perSession: '5', perPeriod: '50' });
    expect(first).toMatchObject({ perCallFrom: '', perCallTo: '1', perPeriodFrom: '', perPeriodTo: '50', perSessionCapTo: '' });
    expect(bindCustomerStepUp(actor, { scope, purpose: 'own.limits', target: agentId, fields: first }).ok).toBe(true);
    const none = ownAgentLimitsStepUpFields(agentId, { hardLimit: '2' }, { hardLimit: 'none' });
    expect(bindCustomerStepUp(actor, { scope, purpose: 'own.limits', target: agentId, fields: none }).ok).toBe(true);
    for (const [field, value] of [
      ['hardLimitTo', 'any'],
      ['hardLimitFrom', 'none'],
      ['perCallTo', 'none'],
      ['perCallTo', '1,5'],
      ['agentId', 'x'],
    ] as const) {
      const sent: Record<string, string> = { ...none, [field]: value };
      expect(bindCustomerStepUp(actor, { scope, purpose: 'own.limits', target: sent.agentId!, fields: sent }).ok).toBe(false);
    }
  });

  it('binds a grid bot profit withdrawal to its bot, request, asset and amount (CB-bots-05)', () => {
    const fields = { botId: '5a5a5a5a-0000-5000-8000-000000000001', requestId: 'req-1', asset: 'USDT', amount: '1.25' };
    const scope = 'trade.step_up.bots.grid.withdrawProfit';
    const bound = bindCustomerStepUp(ACTOR, { scope, purpose: 'bots.grid.withdrawProfit', amount: '1.25', target: fields.botId, fields });
    expect(bound).toMatchObject({ ok: true, scope, amount: '1.25', target: fields.botId });
    expect(bound.ok && bound.payloadHash).toBe(customerStepUpPayloadHash(scope, { ...fields, actor: ACTOR }));
    for (const over of [{ amount: '' }, { amount: '1,25' }, { botId: '' }]) {
      const sent = { ...fields, ...over };
      expect(
        bindCustomerStepUp(ACTOR, { scope, purpose: 'bots.grid.withdrawProfit', amount: sent.amount, target: sent.botId, fields: sent }).ok,
      ).toBe(false);
    }
    expect(bindCustomerStepUp(ACTOR, { scope, purpose: 'bots.grid.withdrawProfit', amount: '9', target: fields.botId, fields })).toEqual({
      ok: false,
      code: 'step_up.amount',
    });
  });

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
    expect(bindCustomerStepUp(ACTOR, { scope, purpose: 'venue.agentAccount', target: fields.keyId, fields }).ok).toBe(false);
  });

  it('binds a P2P take to its ad, coin amount and method, with a held quote when the take names one', () => {
    const fields = {
      offerId: '5f0e8a1b-2c4a-4d7d-8c55-9d1e2f6f0b6f',
      amount: '21.739130434782608695',
      method: 'test-bank-transfer',
    };
    const bound = bindCustomerStepUp(ACTOR, {
      scope: 'p2p.step_up.trades.take',
      purpose: 'trades.take',
      amount: fields.amount,
      target: fields.offerId,
      fields,
    });
    expect(bound).toMatchObject({
      ok: true,
      payloadHash: customerStepUpPayloadHash('p2p.step_up.trades.take', { actor: ACTOR, ...fields }),
    });
    const quoteId = '9d1e2f6f-0b6f-4c1e-8a7d-4c552f6f0e8a';
    expect(
      bindCustomerStepUp(ACTOR, {
        scope: 'p2p.step_up.trades.take',
        purpose: 'trades.take',
        amount: fields.amount,
        target: fields.offerId,
        fields: { ...fields, quoteId },
      }),
    ).toMatchObject({ ok: true, payloadHash: customerStepUpPayloadHash('p2p.step_up.trades.take', { actor: ACTOR, ...fields, quoteId }) });
    expect(
      bindCustomerStepUp(ACTOR, { scope: 'p2p.step_up.trades.take', purpose: 'trades.take', amount: '1', target: fields.offerId, fields }),
    ).toEqual({ ok: false, code: 'step_up.amount' });
    expect(
      bindCustomerStepUp(ACTOR, {
        scope: 'p2p.step_up.trades.take',
        purpose: 'trades.take',
        amount: fields.amount,
        target: fields.offerId,
        fields: { ...fields, tradeId: '0b6f1c1e-4a7d-4c55-9d1e-2f6f0e8a1b2c' },
      }),
    ).toEqual({ ok: false, code: 'step_up.fields' });
  });

  it('binds a P2P release to the order alone, the order id as its target', () => {
    const tradeId = '0b6f1c1e-4a7d-4c55-9d1e-2f6f0e8a1b2c';
    const request = {
      scope: 'p2p.step_up.trades.confirmReceived',
      purpose: 'trades.confirmReceived',
      target: tradeId,
      fields: { tradeId },
    };
    expect(bindCustomerStepUp(ACTOR, request)).toMatchObject({
      ok: true,
      payloadHash: customerStepUpPayloadHash('p2p.step_up.trades.confirmReceived', { actor: ACTOR, tradeId }),
    });
    expect(bindCustomerStepUp(ACTOR, { ...request, target: '9d1e2f6f-0b6f-4c1e-8a7d-4c552f6f0e8a' })).toMatchObject({ ok: false });
    expect(bindCustomerStepUp(ACTOR, { ...request, fields: { tradeId, amount: '10' } })).toEqual({ ok: false, code: 'step_up.fields' });
  });

  it('binds a P2P payment-method change to the method, the kind of change and the digest of its details', async () => {
    const instrumentId = '7c1e0b6f-4a7d-4c55-9d1e-2f6f0e8a1b2c';
    const detailsDigest = await p2pInstrumentDetailsDigest({ iban: 'DE89370400440532013000', account_holder: 'TEST Name' });
    const request = {
      scope: 'p2p.step_up.instruments.change',
      purpose: 'instruments.change',
      target: instrumentId,
      fields: { instrumentId, change: 'create', detailsDigest },
    };
    expect(bindCustomerStepUp(ACTOR, request)).toMatchObject({
      ok: true,
      payloadHash: customerStepUpPayloadHash('p2p.step_up.instruments.change', {
        actor: ACTOR,
        instrumentId,
        change: 'create',
        detailsDigest,
      }),
    });
    expect(bindCustomerStepUp(ACTOR, { ...request, fields: { instrumentId, change: 'remove', detailsDigest: '' } })).toMatchObject({
      ok: true,
    });
    expect(bindCustomerStepUp(ACTOR, { ...request, target: '9d1e2f6f-0b6f-4c1e-8a7d-4c552f6f0e8a' })).toMatchObject({ ok: false });
    expect(bindCustomerStepUp(ACTOR, { ...request, fields: { instrumentId, change: 'create' } })).toMatchObject({ ok: false });
    expect(bindCustomerStepUp(ACTOR, { ...request, fields: { instrumentId, change: 'create', detailsDigest, iban: 'X' } })).toEqual({
      ok: false,
      code: 'step_up.fields',
    });
  });

  it('digests payment details by sorted key, so key order does not matter and any changed value does', async () => {
    const a = await p2pInstrumentDetailsDigest({ iban: 'DE89370400440532013000', account_holder: 'TEST Name' });
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await p2pInstrumentDetailsDigest({ account_holder: 'TEST Name', iban: 'DE89370400440532013000' })).toBe(a);
    expect(await p2pInstrumentDetailsDigest({ account_holder: 'TEST Name', iban: 'DE89370400440532013001' })).not.toBe(a);
    expect(await p2pInstrumentDetailsDigest(undefined)).toBe('');
  });

  it('sorts payroll lines by space id then amount string', () => {
    expect(
      canonicalPayrollLines([
        { toSpaceId: 'b', amount: '2' },
        { toSpaceId: 'a', amount: '10' },
        { toSpaceId: 'a', amount: '2' },
      ]),
    ).toBe('[["a","10"],["a","2"],["b","2"]]');
  });

  it('binds a send to the signed-in user and refuses a client-supplied actor', () => {
    const bound = bindCustomerStepUp(ACTOR, {
      scope: 'bank.step_up.transfers.toUser',
      purpose: 'transfers.toUser',
      amount: '10.50',
      target: 'user-2',
      fields: {
        transferId: 'transfer-1',
        fromSpaceId: 'space-from',
        toUserId: 'user-2',
        assetId: 'USDT',
        amount: '10.50',
      },
    });
    expect(bound.ok).toBe(true);
    if (!bound.ok) return;
    expect(bound.payloadHash).toBe('sha256:ed94a0f0e49b1c63f030f1b90ba43575e859339a9ce3e63783f546024d22d406');
    expect(bound.amount).toBe('10.50');
    expect(bound.target).toBe('user-2');

    const spoofed = bindCustomerStepUp(ACTOR, {
      scope: 'bank.step_up.transfers.toUser',
      purpose: 'transfers.toUser',
      amount: '10.50',
      target: 'user-2',
      fields: {
        actor: 'someone-else',
        transferId: 'transfer-1',
        fromSpaceId: 'space-from',
        toUserId: 'user-2',
        assetId: 'USDT',
        amount: '10.50',
      },
    });
    expect(spoofed).toEqual({ ok: false, code: 'step_up.fields' });
  });

  it('hashes the rate lock of a global send only when the send names one, and refuses one that is not a lock id', () => {
    const fields = {
      idempotencyKey: 'global-send:1',
      fromSpaceId: 'space-from',
      assetId: 'USDT',
      amount: '40',
      toCurrency: 'EUR',
      recipientId: 'recipient-1',
      country: 'DE',
      deliveryMethod: 'sepa',
      compliance: '',
    };
    const begin = (extra: Record<string, string>) =>
      bindCustomerStepUp(ACTOR, {
        scope: 'bank.step_up.global.send',
        purpose: 'global.send',
        amount: '40',
        target: 'recipient-1',
        fields: { ...fields, ...extra },
      });
    const quoteId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
    expect(begin({ quoteId })).toMatchObject({
      ok: true,
      payloadHash: customerStepUpPayloadHash('bank.step_up.global.send', { actor: ACTOR, ...fields, quoteId }),
    });
    expect(begin({})).toMatchObject({
      ok: true,
      payloadHash: customerStepUpPayloadHash('bank.step_up.global.send', { actor: ACTOR, ...fields }),
    });
    for (const extra of [{ quoteId: '' }, { quoteId: 'quote-1' }, { quoteId: ` ${quoteId}` }])
      expect(begin(extra), JSON.stringify(extra)).toEqual({ ok: false, code: 'step_up.fields' });
  });

  it('hashes a note, reference or settled request on a send only when the send carries one, and refuses an empty one', () => {
    const fields = { transferId: 'transfer-1', fromSpaceId: 'space-from', toUserId: 'user-2', assetId: 'USDT', amount: '10.50' };
    const begin = (extra: Record<string, string>) =>
      bindCustomerStepUp(ACTOR, {
        scope: 'bank.step_up.transfers.toUser',
        purpose: 'transfers.toUser',
        amount: '10.50',
        target: 'user-2',
        fields: { ...fields, ...extra },
      });
    const withNote = begin({ note: 'Lunch', reference: 'INV-1', requestId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' });
    expect(withNote).toMatchObject({
      ok: true,
      payloadHash: customerStepUpPayloadHash('bank.step_up.transfers.toUser', {
        actor: ACTOR,
        ...fields,
        note: 'Lunch',
        reference: 'INV-1',
        requestId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      }),
    });
    expect(begin({})).toMatchObject({ ok: true, payloadHash: 'sha256:ed94a0f0e49b1c63f030f1b90ba43575e859339a9ce3e63783f546024d22d406' });
    for (const extra of [
      { note: '' } as Record<string, string>,
      { note: '   ' },
      { note: ' Lunch ' },
      { note: 'x'.repeat(141) },
      { note: 'line\nbreak' },
      { reference: 'INV-1 ' },
      { reference: 'Café' },
      { reference: 'r'.repeat(65) },
      { requestId: 'req-1' },
    ])
      expect(begin(extra), JSON.stringify(extra)).toEqual({ ok: false, code: 'step_up.fields' });
    expect(begin({ memo: 'x' })).toEqual({ ok: false, code: 'step_up.fields' });
    expect(
      bindCustomerStepUp(ACTOR, {
        scope: 'bank.step_up.transfers.create',
        purpose: 'transfers.create',
        amount: '10.50',
        target: 'space-2',
        fields: {
          transferId: 'transfer-1',
          fromSpaceId: 'space-from',
          toSpaceId: 'space-2',
          assetId: 'USDT',
          amount: '10.50',
          requestId: 'r',
        },
      }),
    ).toEqual({ ok: false, code: 'step_up.fields' });
  });

  it('refuses an amount or target that does not match the fields', () => {
    const base = {
      scope: 'bank.step_up.transfers.toUser',
      purpose: 'transfers.toUser',
      target: 'user-2',
      fields: {
        transferId: 'transfer-1',
        fromSpaceId: 'space-from',
        toUserId: 'user-2',
        assetId: 'USDT',
        amount: '10.50',
      },
    };
    expect(bindCustomerStepUp(ACTOR, { ...base, amount: '11.00' })).toEqual({ ok: false, code: 'step_up.amount' });
    expect(bindCustomerStepUp(ACTOR, { ...base, amount: '10.50', target: 'user-3' })).toEqual({ ok: false, code: 'step_up.target' });
    expect(bindCustomerStepUp(ACTOR, { ...base, amount: '10.50', purpose: 'transfers.create' })).toEqual({
      ok: false,
      code: 'step_up.purpose',
    });
  });

  it('requires no amount on add-member and allows an empty withdraw destination', () => {
    const member = bindCustomerStepUp(ACTOR, {
      scope: 'bank.step_up.business.addMember',
      purpose: 'business.addMember',
      target: 'user-2',
      fields: { accountId: 'acct-1', userId: 'user-2', role: 'checker' },
    });
    expect(member.ok).toBe(true);
    if (member.ok) expect(member.amount).toBeNull();

    const removed = bindCustomerStepUp(ACTOR, {
      scope: 'bank.step_up.business.removeMember',
      purpose: 'business.removeMember',
      target: 'user-2',
      fields: { accountId: 'acct-1', userId: 'user-2', requestId: 'req-1' },
    });
    expect(removed.ok).toBe(true);
    if (removed.ok) {
      expect(removed.amount).toBeNull();
      expect(removed.payloadHash).toBe(
        customerStepUpPayloadHash('bank.step_up.business.removeMember', {
          actor: ACTOR,
          accountId: 'acct-1',
          userId: 'user-2',
          requestId: 'req-1',
        }),
      );
    }

    const role = bindCustomerStepUp(ACTOR, {
      scope: 'bank.step_up.business.setMemberRole',
      purpose: 'business.setMemberRole',
      target: 'user-2',
      fields: { accountId: 'acct-1', userId: 'user-2', role: 'checker', requestId: 'req-2' },
    });
    expect(role.ok).toBe(true);
    if (role.ok) expect(role.target).toBe('user-2');

    const issued = bindCustomerStepUp(ACTOR, {
      scope: 'bank.step_up.cards.issue',
      purpose: 'cards.issue',
      amount: '10',
      target: 'card-1',
      fields: {
        cardId: 'card-1',
        assetId: 'USDT',
        settlementAssetId: '',
        cashbackBps: '',
        perAuthorizationLimit: '10',
        cardType: 'virtual',
        shippingAddress: '',
      },
    });
    expect(issued.ok).toBe(true);
    if (issued.ok) {
      expect(issued.payloadHash).toBe(
        customerStepUpPayloadHash('bank.step_up.cards.issue', {
          actor: ACTOR,
          cardId: 'card-1',
          assetId: 'USDT',
          settlementAssetId: '',
          cashbackBps: '',
          perAuthorizationLimit: '10',
          cardType: 'virtual',
          shippingAddress: '',
        }),
      );
    }

    const limits = bindCustomerStepUp(ACTOR, {
      scope: 'bank.step_up.cards.setLimits',
      purpose: 'cards.setLimits',
      amount: '90',
      target: 'card-1',
      fields: {
        cardId: 'card-1',
        commandId: 'cmd-1',
        perAuthorizationLimit: '90',
        dailyLimit: 'null',
        monthlyLimit: '',
        cashLimit: '',
      },
    });
    expect(limits.ok).toBe(true);

    const reveal = bindCustomerStepUp(ACTOR, {
      scope: 'bank.step_up.cards.reveal',
      purpose: 'cards.reveal',
      target: 'card-1',
      fields: { cardId: 'card-1', revealId: 'rev-1' },
    });
    expect(reveal.ok).toBe(true);

    const pinReveal = bindCustomerStepUp(ACTOR, {
      scope: 'bank.step_up.cards.pinReveal',
      purpose: 'cards.pinReveal',
      target: 'card-1',
      fields: { cardId: 'card-1', revealId: 'rev-2' },
    });
    expect(pinReveal.ok).toBe(true);

    const pinSet = bindCustomerStepUp(ACTOR, {
      scope: 'bank.step_up.cards.pinSet',
      purpose: 'cards.pinSet',
      target: 'card-1',
      fields: { cardId: 'card-1', commandId: 'cmd-2' },
    });
    expect(pinSet.ok).toBe(true);

    const ramp = bindCustomerStepUp(ACTOR, {
      scope: 'bank.step_up.ramps.offramp',
      purpose: 'ramps.offramp',
      amount: '5.00',
      fields: {
        offrampId: '11111111-1111-4111-8111-111111111111',
        assetId: 'USDT',
        amount: '5.00',
        kind: 'crypto',
        destinationRef: '',
        clientRef: 'client-1',
      },
    });
    expect(ramp.ok).toBe(true);
    if (ramp.ok) expect(ramp.target).toBeNull();
  });

  it('binds an email change and a phone change to the address, and a phone removal to the number', () => {
    const email = bindCustomerStepUp(ACTOR, {
      scope: 'identity.step_up.email_change',
      purpose: 'account.email.change',
      target: 'next@example.com',
      fields: { newEmail: 'next@example.com' },
    });
    expect(email.ok).toBe(true);
    if (email.ok) expect(email.target).toBe('next@example.com');

    const phone = bindCustomerStepUp(ACTOR, {
      scope: 'identity.step_up.phone_change',
      purpose: 'account.phone.change',
      target: '+14155552671',
      fields: { newPhone: '+14155552671' },
    });
    expect(phone.ok).toBe(true);

    const remove = bindCustomerStepUp(ACTOR, {
      scope: 'identity.step_up.phone_remove',
      purpose: 'account.phone.remove',
      target: '+14155552671',
      fields: { phone: '+14155552671' },
    });
    expect(remove.ok).toBe(true);
    const close = bindCustomerStepUp(ACTOR, {
      scope: 'identity.step_up.close_account',
      purpose: 'account.close',
      target: '11111111-1111-4111-8111-111111111111',
      fields: { intent: 'request', clientRequestId: '11111111-1111-4111-8111-111111111111' },
    });
    expect(close.ok).toBe(true);
    if (!close.ok) return;
    expect(close.payloadHash).toBe(
      customerStepUpPayloadHash('identity.step_up.close_account', {
        actor: ACTOR,
        intent: 'request',
        clientRequestId: '11111111-1111-4111-8111-111111111111',
      }),
    );
    if (!email.ok) return;
    expect(email.payloadHash).toBe(
      customerStepUpPayloadHash('identity.step_up.email_change', { actor: ACTOR, newEmail: 'next@example.com' }),
    );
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
