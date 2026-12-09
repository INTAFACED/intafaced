import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { matchesOwnerActionTypedData } from './TradingSession';
import { dropUncertainOrder, freshKey, heldKey, keepKey, keepUncertainOrder, orderKey, readUncertainOrder } from './trading-session';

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

describe('the trading session key, on this device only', () => {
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
});

describe('signing out ends the session key on this device', () => {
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
    for (const agentName of ['trading-session2 valid_until 1762675200000', 'trading-session3 valid_until 1762675200000']) {
      expect(
        matchesOwnerActionTypedData(
          { ...valid, message: { ...valid.message, agentName } },
          { kind: 'approve_agent', agentAddress: AGENT },
          TEST_CTX,
        ),
      ).toBe(true);
    }
    for (const agentName of ['trading-session4 valid_until 1762675200000', 'trading-session1', 'trading-session2x', 'trading-session-2']) {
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
    const second = { ...valid, message: { ...valid.message, agentName: `trading-session2 valid_until ${Number(nonce) + 86_400_000}` } };
    expect(
      matchesOwnerActionTypedData(second, { kind: 'revoke_agent', agentAddress: AGENT, agentName: 'trading-session2' }, TEST_CTX),
    ).toBe(true);
    expect(matchesOwnerActionTypedData(second, { kind: 'revoke_agent', agentAddress: AGENT, agentName: 'trading-session' }, TEST_CTX)).toBe(
      false,
    );
    expect(matchesOwnerActionTypedData(valid, { kind: 'revoke_agent', agentAddress: AGENT, agentName: 'trading-session2' }, TEST_CTX)).toBe(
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
});
