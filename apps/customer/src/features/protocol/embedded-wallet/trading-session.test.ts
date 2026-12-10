import { describe, expect, it } from 'vitest';
import { hashTypedData, keccak256, recoverTypedDataAddress, toHex } from 'viem';
import { decimalAtLeast, matchesOwnerActionTypedData } from './TradingSession';
import { testProviderClient } from './provider-client';
import { forgetDeviceSessionKeys } from '../../../shared/device-session-key';
import {
  dropKey,
  dropUncertainOrder,
  freshKey,
  heldKey,
  keepKey,
  keepUncertainOrder,
  keyFor,
  orderKey,
  readUncertainOrder,
  signWithSessionKey,
  type SessionView,
} from './trading-session';

// J-wallet-22 #8 on the page: the session key is made here and kept in this tab; it is used only for this sign-in's live
// session; it signs orders itself with no passkey; the owner's approval goes to the provider as typed data.

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    raw: m,
  };
}

const view = (agentAddress: string, state: SessionView['state']): SessionView => ({
  sessionId: 'fam.1',
  actionKey: 'session-key:u:v:fam.1',
  agentAddress,
  validUntil: null,
  state,
  replacedBy: null,
  refusal: null,
});

const typedData = {
  domain: { name: 'INTAFACED TEST venue simulator', version: '1', chainId: 1337000 },
  types: { Action: [{ name: 'kind', type: 'string' }] },
  primaryType: 'Action' as const,
  message: { kind: 'place_order' },
};

describe('the trading session key, on this device only', () => {
  it('a fresh key is kept in this tab under the person, and only its address is what anyone else is told', async () => {
    const store = memoryStorage();
    const key = await freshKey('user-1', store);
    expect(key.address).toMatch(/^0x[0-9a-f]{40}$/);
    expect(heldKey('user-1', store)).toEqual(key);
    expect(heldKey('user-2', store)).toBeNull();
    const second = await freshKey('user-1', store);
    expect(second.address).not.toBe(key.address);
    dropKey('user-1', store);
    expect(heldKey('user-1', store)).toBeNull();
    // A tampered entry is not a key.
    store.setItem('intafaced.venue-session-key:user-1', JSON.stringify({ address: 'x', privateKey: 'y' }));
    expect(heldKey('user-1', store)).toBeNull();
  });

  it('the ticket count and an order still waiting for its answer are kept with the key, so no press in this tab reuses an order key', async () => {
    const store = memoryStorage();
    const key = await freshKey('user-1', store);
    expect(key).toMatchObject({ nextTicket: 1, pendingOrder: null });
    const pendingOrder = {
      key: orderKey('user-1', 'fam.1', 1),
      intent: { kind: 'place_order', clientOrderKey: orderKey('user-1', 'fam.1', 1) },
    };
    keepKey('user-1', { ...key, pendingOrder }, store);
    // A reload reads the same pending order back: the next press re-sends it, not a new one.
    expect(heldKey('user-1', store)).toEqual({ ...key, pendingOrder });
    keepKey('user-1', { ...key, pendingOrder: null, nextTicket: 2 }, store);
    expect(heldKey('user-1', store)).toMatchObject({ nextTicket: 2, pendingOrder: null });
  });

  it('the held key is used only for this sign-in’s live session; an approval still out keeps it; anything else drops it', () => {
    const held = {
      address: '0x00000000000000000000000000000000000000a1',
      privateKey: `0x${'1'.repeat(64)}` as const,
      nextTicket: 1,
      pendingOrder: null,
    };
    expect(keyFor(view(held.address, 'live'), held)).toBe('use');
    expect(keyFor(view(held.address, 'awaiting_signature'), held)).toBe('pending');
    expect(keyFor(view(held.address, 'approving'), held)).toBe('pending');
    for (const state of ['expired', 'ended', 'replaced', 'refused'] as const) expect(keyFor(view(held.address, state), held)).toBe('drop');
    // After a sign-out, the next sign-in has no session (or another key): the old key is never this session's.
    expect(keyFor(null, held)).toBe('drop');
    expect(keyFor(view('0x00000000000000000000000000000000000000b2', 'live'), held)).toBe('drop');
    expect(keyFor(view(held.address, 'live'), null)).toBe('none');
  });

  it('the session key signs a prepared action itself, recoverable to its own address', async () => {
    const key = await freshKey('user-1', memoryStorage());
    const digest = hashTypedData(typedData);
    const signed = await signWithSessionKey(key, { digest, typedData, venueClientOrderId: null });
    expect(signed.digest).toBe(digest);
    expect(signed.signedBy).toBe(key.address);
    expect((await recoverTypedDataAddress({ ...typedData, signature: signed.signature as `0x${string}` })).toLowerCase()).toBe(key.address);
  });

  it('order keys are business keys from the session and the ticket count', () => {
    expect(orderKey('u1', 'fam.2', 3)).toBe('order:u1:session:fam.2:3');
  });

  it('compares basis points exactly, as decimal strings', () => {
    expect(decimalAtLeast('1', '1')).toBe(true);
    expect(decimalAtLeast('0.9', '1')).toBe(false);
    expect(decimalAtLeast('0.30000000000000001', '0.3')).toBe(true);
    expect(decimalAtLeast('0.3', '0.30000000000000001')).toBe(false);
    expect(decimalAtLeast('not', '1')).toBe(false);
  });

  it('the owner’s approval is signed at the provider as typed data, only after the passkey answers that exact payload', async () => {
    const calls: Array<[string, unknown]> = [];
    const client = testProviderClient({
      post: async (path, body) => {
        calls.push([path, body]);
        if (path === 'challenge') return { status: 200, body: { challenge: 'Y2g', allowCredentials: ['Y3JlZA'] } };
        return { status: 200, body: { signature: '0xsig', address: '0xabc' } };
      },
      assert: async () => ({ ok: true, data: { credentialId: 'Y3JlZA', clientDataJSON: 'e30', authenticatorData: 'AA', signature: 'AA' } }),
    });
    expect(await client.signTypedData('w1', typedData)).toEqual({ ok: true, data: { signature: '0xsig', address: '0xabc' } });
    expect(
      calls.map(([path, body]) => [
        path,
        (body as { action?: string; payload: unknown }).action ?? null,
        (body as { payload: unknown }).payload,
      ]),
    ).toEqual([
      ['challenge', 'signtyped', { typedData }],
      ['signtyped', null, { typedData }],
    ]);
    // The passkey check does not pass: nothing is signed.
    const noPasskey = testProviderClient({
      post: async (path) =>
        path === 'challenge' ? { status: 200, body: { challenge: 'Y2g', allowCredentials: [] } } : { status: 200, body: {} },
      assert: async () => ({ ok: false, failure: 'passkey' }),
    });
    expect(await noPasskey.signTypedData('w1', typedData)).toEqual({ ok: false, failure: 'passkey' });
  });
});

describe('signing out ends the session key on this device', () => {
  it('drops every trading-session key the tab holds, and nothing else', async () => {
    const m = new Map<string, string>();
    const store = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
      get length() {
        return m.size;
      },
      key: (i: number) => [...m.keys()][i] ?? null,
    };
    await freshKey('user-1', store);
    await freshKey('user-2', store);
    store.setItem('intafaced.other', 'kept');
    expect(heldKey('user-1', store)).not.toBeNull();
    forgetDeviceSessionKeys(store);
    expect(heldKey('user-1', store)).toBeNull();
    expect(heldKey('user-2', store)).toBeNull();
    expect(store.getItem('intafaced.other')).toBe('kept');
  });

  it('keeps an uncertain order outside the session-key prefix with no key material', () => {
    const store = memoryStorage();
    const owner = '0x1111111111111111111111111111111111111111';
    const key = orderKey('user-1', 'fam.1', 1);
    keepUncertainOrder('user-1', { key, owner: owner.toUpperCase() }, store);
    expect(readUncertainOrder('user-1', store)).toEqual({ key, owner });
    expect(readUncertainOrder('user-2', store)).toBeNull();
    // Stored under its own prefix so dropping session keys never wipes it, and holding no key material.
    expect([...store.raw.keys()]).toEqual(['intafaced.venue-pending-order:user-1']);
    expect(store.raw.get('intafaced.venue-pending-order:user-1')).toBe(JSON.stringify({ key, owner }));
    dropUncertainOrder('user-1', store);
    expect(readUncertainOrder('user-1', store)).toBeNull();
    // Tampered storage is ignored.
    store.setItem('intafaced.venue-pending-order:user-1', JSON.stringify({ key: '', owner: 'not-an-address' }));
    expect(readUncertainOrder('user-1', store)).toBeNull();
  });
});

describe('matchesOwnerActionTypedData (#12776)', () => {
  const OWNER = '0x1111111111111111111111111111111111111111';
  const AGENT = '0x00000000000000000000000000000000000000a1';
  const OTHER = '0x9999999999999999999999999999999999999999';
  const BUILDER = '0x2222222222222222222222222222222222222222';
  const ZERO = '0x0000000000000000000000000000000000000000';
  const TEST_CTX = { owner: OWNER, venueId: 'test-venue', test: true };
  const LIVE_CTX = { owner: OWNER, venueId: 'hyperliquid', test: false };

  const HL_DOMAIN = { name: 'HyperliquidSignTransaction', version: '1', chainId: 421614, verifyingContract: ZERO };
  const HL_APPROVE_AGENT_TYPES = {
    'HyperliquidTransaction:ApproveAgent': [
      { name: 'hyperliquidChain', type: 'string' },
      { name: 'agentAddress', type: 'address' },
      { name: 'agentName', type: 'string' },
      { name: 'nonce', type: 'uint64' },
    ],
  };
  const HL_APPROVE_BUILDER_TYPES = {
    'HyperliquidTransaction:ApproveBuilderFee': [
      { name: 'hyperliquidChain', type: 'string' },
      { name: 'maxFeeRate', type: 'string' },
      { name: 'builder', type: 'address' },
      { name: 'nonce', type: 'uint64' },
    ],
  };
  const SIM_DOMAIN = { name: 'INTAFACED TEST venue simulator', version: '1', chainId: 1337000 };
  const SIM_TYPES = {
    Action: [
      { name: 'venue', type: 'string' },
      { name: 'owner', type: 'string' },
      { name: 'subAccount', type: 'string' },
      { name: 'signer', type: 'string' },
      { name: 'signerRole', type: 'string' },
      { name: 'kind', type: 'string' },
      { name: 'payload', type: 'string' },
      { name: 'nonce', type: 'string' },
    ],
  };

  const simAction = (kind: string, payload: unknown, overrides: Record<string, unknown> = {}) => ({
    domain: SIM_DOMAIN,
    types: SIM_TYPES,
    primaryType: 'Action',
    message: {
      venue: 'test-venue',
      owner: OWNER,
      subAccount: '',
      signer: OWNER,
      signerRole: 'owner',
      kind,
      payload: JSON.stringify(payload),
      nonce: '1762646400000',
      ...overrides,
    },
  });

  const standIn = (revoked: string, nonce: string) =>
    `0x${keccak256(toHex(`intafaced hyperliquid revoked agent ${revoked.toLowerCase()} ${nonce}`)).slice(-40)}`;

  it('accepts Hyperliquid ApproveAgent only for this tab’s own session key and chain', () => {
    const valid = {
      domain: HL_DOMAIN,
      types: HL_APPROVE_AGENT_TYPES,
      primaryType: 'HyperliquidTransaction:ApproveAgent',
      message: {
        hyperliquidChain: 'Testnet',
        agentAddress: AGENT,
        agentName: 'trading-session valid_until 1762675200000',
        nonce: '1762646400000',
      },
    };
    expect(matchesOwnerActionTypedData(valid, { kind: 'approve_agent', agentAddress: AGENT }, TEST_CTX)).toBe(true);
    // A second device's key is approved under its own session key name.
    for (const agentName of ['trade-session2 valid_until 1762675200000', 'trade-session3 valid_until 1762675200000']) {
      expect(
        matchesOwnerActionTypedData(
          { ...valid, message: { ...valid.message, agentName } },
          { kind: 'approve_agent', agentAddress: AGENT },
          TEST_CTX,
        ),
      ).toBe(true);
    }
    for (const agentName of [
      'trade-session4 valid_until 1762675200000',
      'trading-session2 valid_until 1762675200000',
      'trade-session1',
      'trade-session2x',
      'trade-session-2',
    ]) {
      expect(
        matchesOwnerActionTypedData(
          { ...valid, message: { ...valid.message, agentName } },
          { kind: 'approve_agent', agentAddress: AGENT },
          TEST_CTX,
        ),
      ).toBe(false);
    }
    expect(
      matchesOwnerActionTypedData(
        { ...valid, message: { ...valid.message, agentName: 'trading-session', nonce: 1762646400000n } },
        { kind: 'approve_agent', agentAddress: AGENT.toUpperCase() },
        TEST_CTX,
      ),
    ).toBe(true);
    expect(
      matchesOwnerActionTypedData(
        { ...valid, message: { ...valid.message, hyperliquidChain: 'Mainnet' } },
        { kind: 'approve_agent', agentAddress: AGENT },
        LIVE_CTX,
      ),
    ).toBe(true);

    // Wrong key, wrong name, wrong chain, withdrawal, extra fields, or bad domain are refused.
    expect(matchesOwnerActionTypedData(valid, { kind: 'approve_agent', agentAddress: OTHER }, TEST_CTX)).toBe(false);
    expect(
      matchesOwnerActionTypedData(
        { ...valid, message: { ...valid.message, agentName: 'other-bot' } },
        { kind: 'approve_agent', agentAddress: AGENT },
        TEST_CTX,
      ),
    ).toBe(false);
    expect(
      matchesOwnerActionTypedData(
        { ...valid, message: { ...valid.message, hyperliquidChain: 'Mainnet' } },
        { kind: 'approve_agent', agentAddress: AGENT },
        TEST_CTX,
      ),
    ).toBe(false);
    expect(matchesOwnerActionTypedData(valid, { kind: 'approve_agent', agentAddress: AGENT }, LIVE_CTX)).toBe(false);
    expect(
      matchesOwnerActionTypedData(
        { ...valid, message: { ...valid.message, extra: '1' } },
        { kind: 'approve_agent', agentAddress: AGENT },
        TEST_CTX,
      ),
    ).toBe(false);
    expect(
      matchesOwnerActionTypedData(
        { ...valid, domain: { ...HL_DOMAIN, verifyingContract: OTHER } },
        { kind: 'approve_agent', agentAddress: AGENT },
        TEST_CTX,
      ),
    ).toBe(false);
  });

  it('accepts Hyperliquid revoke only when ApproveAgent replaces trading-session with this key’s keyless stand-in', () => {
    const nonce = '1762646400000';
    // Fixed vector matching packages/venue-hyperliquid/src/venue.test.ts keylessStandIn(AGENT, '1762646400000').
    expect(standIn(AGENT, nonce)).toBe('0x81ac6ec1caafeda86fe627ea69432025ca9610af');
    const valid = {
      domain: HL_DOMAIN,
      types: HL_APPROVE_AGENT_TYPES,
      primaryType: 'HyperliquidTransaction:ApproveAgent',
      message: {
        hyperliquidChain: 'Testnet',
        agentAddress: '0x81ac6ec1caafeda86fe627ea69432025ca9610af',
        agentName: `trading-session valid_until ${Number(nonce) + 86_400_000}`,
        nonce,
      },
    };
    expect(matchesOwnerActionTypedData(valid, { kind: 'revoke_agent', agentAddress: AGENT, agentName: 'trading-session' }, TEST_CTX)).toBe(
      true,
    );
    // Approving an attacker key or the session key itself under End is refused.
    expect(
      matchesOwnerActionTypedData(
        { ...valid, message: { ...valid.message, agentAddress: OTHER } },
        { kind: 'revoke_agent', agentAddress: AGENT, agentName: 'trading-session' },
        TEST_CTX,
      ),
    ).toBe(false);
    expect(
      matchesOwnerActionTypedData(
        { ...valid, message: { ...valid.message, agentAddress: AGENT } },
        { kind: 'revoke_agent', agentAddress: AGENT, agentName: 'trading-session' },
        TEST_CTX,
      ),
    ).toBe(false);
    expect(matchesOwnerActionTypedData(valid, { kind: 'revoke_agent', agentAddress: OTHER, agentName: 'trading-session' }, TEST_CTX)).toBe(
      false,
    );
    expect(
      matchesOwnerActionTypedData(
        { ...valid, message: { ...valid.message, agentName: 'trading-session' } },
        { kind: 'revoke_agent', agentAddress: AGENT, agentName: 'trading-session' },
        TEST_CTX,
      ),
    ).toBe(false);
    // Each device's key has its own name, and the stand-in takes the revoked key's own name: never another
    // device's, which would end that device's session, and never a name that is no session key's.
    const second = { ...valid, message: { ...valid.message, agentName: `trade-session2 valid_until ${Number(nonce) + 86_400_000}` } };
    expect(matchesOwnerActionTypedData(second, { kind: 'revoke_agent', agentAddress: AGENT, agentName: 'trade-session2' }, TEST_CTX)).toBe(
      true,
    );
    expect(matchesOwnerActionTypedData(second, { kind: 'revoke_agent', agentAddress: AGENT, agentName: 'trading-session' }, TEST_CTX)).toBe(
      false,
    );
    expect(matchesOwnerActionTypedData(valid, { kind: 'revoke_agent', agentAddress: AGENT, agentName: 'trade-session2' }, TEST_CTX)).toBe(
      false,
    );
    const assistant = { ...valid, message: { ...valid.message, agentName: `assistant valid_until ${Number(nonce) + 86_400_000}` } };
    expect(matchesOwnerActionTypedData(assistant, { kind: 'revoke_agent', agentAddress: AGENT, agentName: 'assistant' }, TEST_CTX)).toBe(
      false,
    );
  });

  it('accepts Hyperliquid ApproveBuilderFee only for our exact builder and fee rate', () => {
    const valid = (maxFeeRate: string, builder = BUILDER) => ({
      domain: HL_DOMAIN,
      types: HL_APPROVE_BUILDER_TYPES,
      primaryType: 'HyperliquidTransaction:ApproveBuilderFee',
      message: { hyperliquidChain: 'Testnet', maxFeeRate, builder, nonce: '1762646400000' },
    });
    expect(matchesOwnerActionTypedData(valid('0.01%'), { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: '1' }, TEST_CTX)).toBe(
      true,
    );
    expect(
      matchesOwnerActionTypedData(valid('0.005%'), { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: '0.5' }, TEST_CTX),
    ).toBe(true);
    expect(matchesOwnerActionTypedData(valid('0%'), { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: '0' }, TEST_CTX)).toBe(
      true,
    );
    // Wrong builder, wrong rate, or missing percent sign are refused.
    expect(
      matchesOwnerActionTypedData(valid('0.01%', OTHER), { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: '1' }, TEST_CTX),
    ).toBe(false);
    expect(matchesOwnerActionTypedData(valid('1%'), { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: '1' }, TEST_CTX)).toBe(
      false,
    );
    expect(matchesOwnerActionTypedData(valid('0.02%'), { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: '1' }, TEST_CTX)).toBe(
      false,
    );
    expect(matchesOwnerActionTypedData(valid('0.01'), { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: '1' }, TEST_CTX)).toBe(
      false,
    );
  });

  it('accepts TEST venue simulator actions only on a TEST venue and only for the matching intent', () => {
    const approve = simAction('approve_agent', {
      agentAddress: AGENT,
      agentName: 'trading-session',
      kind: 'approve_agent',
      validUntil: '2026-12-04T08:00:00.000Z',
    });
    const revoke = simAction('revoke_agent', { agentAddress: AGENT, kind: 'revoke_agent' });
    const fee = simAction('approve_builder_fee', { builder: BUILDER, kind: 'approve_builder_fee', maxFeeBps: '1' });

    expect(matchesOwnerActionTypedData(approve, { kind: 'approve_agent', agentAddress: AGENT }, TEST_CTX)).toBe(true);
    expect(matchesOwnerActionTypedData(revoke, { kind: 'revoke_agent', agentAddress: AGENT, agentName: 'trading-session' }, TEST_CTX)).toBe(
      true,
    );
    expect(matchesOwnerActionTypedData(fee, { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: '1' }, TEST_CTX)).toBe(true);

    // Refused on non-TEST venues, on wrong owner/venue/subAccount, or on mismatched intent/payload.
    expect(matchesOwnerActionTypedData(approve, { kind: 'approve_agent', agentAddress: AGENT }, LIVE_CTX)).toBe(false);
    expect(matchesOwnerActionTypedData(approve, { kind: 'approve_agent', agentAddress: OTHER }, TEST_CTX)).toBe(false);
    expect(matchesOwnerActionTypedData(revoke, { kind: 'revoke_agent', agentAddress: OTHER, agentName: 'trading-session' }, TEST_CTX)).toBe(
      false,
    );
    expect(matchesOwnerActionTypedData(fee, { kind: 'approve_builder_fee', builder: BUILDER, maxFeeBps: '2' }, TEST_CTX)).toBe(false);
    expect(
      matchesOwnerActionTypedData(
        simAction(
          'approve_agent',
          { agentAddress: AGENT, agentName: 'trading-session', kind: 'approve_agent', validUntil: null },
          { owner: OTHER },
        ),
        { kind: 'approve_agent', agentAddress: AGENT },
        TEST_CTX,
      ),
    ).toBe(false);
    expect(
      matchesOwnerActionTypedData(
        simAction('withdraw', { kind: 'withdraw', destination: OTHER, amount: '10000' }),
        { kind: 'approve_agent', agentAddress: AGENT },
        TEST_CTX,
      ),
    ).toBe(false);
  });

  // J-wallet-27 #3: the wallet signs a send only to the person's own post-quantum account, for the amount they typed.
  it('accepts a send only to the expected account, of the expected amount, on the venue and chain in force', () => {
    const PQ = '0x3333333333333333333333333333333333333333';
    const expected = { kind: 'usd_send', destination: PQ, amount: '100' } as const;
    const sim = (payload: Record<string, unknown>) =>
      simAction('usd_send', { amount: '100', asset: 'USDC', destination: PQ, kind: 'usd_send', sendKey: `pq-send:${OWNER}:1`, ...payload });
    expect(matchesOwnerActionTypedData(sim({}), expected, TEST_CTX)).toBe(true);
    expect(matchesOwnerActionTypedData(sim({ amount: '100.000' }), expected, TEST_CTX)).toBe(true);
    expect(matchesOwnerActionTypedData(sim({ destination: OTHER }), expected, TEST_CTX)).toBe(false);
    expect(matchesOwnerActionTypedData(sim({ amount: '1000' }), expected, TEST_CTX)).toBe(false);
    expect(matchesOwnerActionTypedData(sim({ asset: 'BTC' }), expected, TEST_CTX)).toBe(false);
    expect(matchesOwnerActionTypedData(sim({ extra: 'x' }), expected, TEST_CTX)).toBe(false);
    expect(matchesOwnerActionTypedData(sim({}), expected, LIVE_CTX)).toBe(false);

    const hl = (message: Record<string, unknown>) => ({
      domain: HL_DOMAIN,
      types: {
        'HyperliquidTransaction:UsdSend': [
          { name: 'hyperliquidChain', type: 'string' },
          { name: 'destination', type: 'string' },
          { name: 'amount', type: 'string' },
          { name: 'time', type: 'uint64' },
        ],
      },
      primaryType: 'HyperliquidTransaction:UsdSend',
      message: { hyperliquidChain: 'Testnet', destination: PQ, amount: '100', time: '1762646400000', ...message },
    });
    expect(matchesOwnerActionTypedData(hl({}), expected, TEST_CTX)).toBe(true);
    expect(matchesOwnerActionTypedData(hl({ destination: OTHER }), expected, TEST_CTX)).toBe(false);
    expect(matchesOwnerActionTypedData(hl({ amount: '99' }), expected, TEST_CTX)).toBe(false);
    expect(matchesOwnerActionTypedData(hl({ hyperliquidChain: 'Mainnet' }), expected, TEST_CTX)).toBe(false);
    // A withdrawal is never taken for a send, whatever its fields.
    expect(
      matchesOwnerActionTypedData(simAction('withdraw', { kind: 'withdraw', destination: PQ, amount: '100' }), expected, TEST_CTX),
    ).toBe(false);
  });
});
