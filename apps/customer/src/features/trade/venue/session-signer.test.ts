import { describe, expect, it, vi } from 'vitest';
import { DEVICE_SESSION_KEY_PREFIX } from '../../../shared/device-session-key';
import type { HeldKey, SessionView } from '../../protocol/plain';
import type { OrderIntent, VenueIntent } from '../venue-api';
import { approveAgent } from './approvals.testkit';
import {
  NOT_WHAT_WAS_ASKED,
  SESSION_SIGNED_KINDS,
  chooseSigner,
  signedKindOf,
  startSession,
  type SessionStartDeps,
} from './session-signer';

// External: The beta's "place an order" step on a venue whose orders the owner's wallet cannot sign (Hyperliquid's L1 actions name
// chain 1337): who signs each desk action, what the desk says about the session, and every branch of starting one.

const OWNER = '0x1111111111111111111111111111111111111111';
const AGENT = '0x2222222222222222222222222222222222222222';
const live: HeldKey = { address: AGENT, privateKey: `0x${'ab'.repeat(32)}`, nextTicket: 1, pendingOrder: null };

const ALL_KINDS: VenueIntent['kind'][] = [
  'place_order',
  'place_orders',
  'cancel_order',
  'amend_order',
  'replace_order',
  'cancel_orders',
  'schedule_cancel',
  'update_leverage',
  'approve_builder_fee',
  'withdraw',
  'create_sub_account',
  'sub_account_transfer',
  'market_margin_transfer',
  'update_isolated_margin',
  'spot_perps_transfer',
  'set_account_mode',
  'set_position_mode',
  'move_position',
  'vault_transfer',
  'staking_transfer',
  'staking_delegate',
];
const OWNER_ONLY: VenueIntent['kind'][] = [
  'withdraw',
  'approve_builder_fee',
  'create_sub_account',
  'sub_account_transfer',
  'market_margin_transfer',
  'spot_perps_transfer',
  'set_account_mode',
  'set_position_mode',
  'move_position',
  'vault_transfer',
  'staking_transfer',
  'staking_delegate',
  'place_orders',
];

describe('who signs a desk action', () => {
  const sessionVenue = { tradesSignedBy: 'session_key' as const, live };

  // Catches: an entry with its exits asking the wallet, which can't sign on such a venue, or a split order quietly signed by the key;
  // both are the same intent kind to the types.
  it('an entry with its exits is signed like one order, and a split order still asks the wallet', () => {
    const order: OrderIntent = {
      kind: 'place_order',
      symbol: 'BTC-PERP',
      side: 'buy',
      type: 'market',
      amount: '1',
      price: '100',
      timeInForce: 'IOC',
      reduceOnly: false,
      clientOrderKey: 'k:entry',
      builderFee: null,
    };
    const signerOf = (orders: OrderIntent[]) =>
      chooseSigner(signedKindOf({ kind: 'place_orders', actionKey: 'k', orders }), OWNER, sessionVenue);
    expect(signerOf([order, { ...order, clientOrderKey: 'k:stop_loss', parentClientOrderKey: 'k:entry' }])).toEqual({
      signer: { role: 'agent', address: AGENT },
    });
    expect(signerOf([order, { ...order, clientOrderKey: 'k:2' }])).toEqual(chooseSigner('place_orders', OWNER, sessionVenue));
    expect(signerOf([order, { ...order, clientOrderKey: 'k:2' }])).toMatchObject({ signer: { role: 'owner' } });
  });

  it('never the key for an approval, a withdrawal, any move of funds or orders signed together, even while it is live', () => {
    for (const kind of OWNER_ONLY) {
      expect(SESSION_SIGNED_KINDS.has(kind)).toBe(false);
      expect(chooseSigner(kind, OWNER, sessionVenue)).toEqual({ signer: { role: 'owner', address: OWNER } });
      expect(chooseSigner(kind, OWNER, { tradesSignedBy: 'session_key', live: null })).toEqual({
        signer: { role: 'owner', address: OWNER },
      });
    }
    expect(ALL_KINDS.filter((k) => !SESSION_SIGNED_KINDS.has(k)).sort()).toEqual([...OWNER_ONLY].sort());
  });

  // Catches: a session key asked to sign any group of orders, or refused the one group that turns a position round, which split the reverse in two.
  it('the key signs a close and an equal open together as one order, and no other group', () => {
    const close: OrderIntent = {
      kind: 'place_order',
      symbol: 'ETH-PERP',
      side: 'sell',
      type: 'market',
      amount: '1',
      price: '2900',
      timeInForce: 'IOC',
      reduceOnly: true,
      clientOrderKey: 'k:close',
      builderFee: null,
    };
    const open: OrderIntent = { ...close, reduceOnly: false, clientOrderKey: 'k:open' };
    const signedAs = (...orders: OrderIntent[]) => signedKindOf({ kind: 'place_orders', actionKey: 'k', orders });
    expect(signedAs(close, open)).toBe('place_order');
    for (const other of [
      [open, close],
      [close, { ...open, amount: '2' }],
      [close, { ...open, side: 'buy' as const }],
      [close, { ...open, price: '2800' }],
      [close, { ...open, symbol: 'BTC-PERP' }],
      [close, { ...open, timeInForce: 'GTC' as const }],
      [close, open, open],
    ])
      expect(signedAs(...other)).toBe('place_orders');
  });

  it('on a venue only a session key trades on, with no live key, an order has no signer: the desk offers the session', () => {
    expect(chooseSigner('place_order', OWNER, { tradesSignedBy: 'session_key', live: null })).toEqual({ needs: 'session' });
    expect(chooseSigner('cancel_order', OWNER, { tradesSignedBy: 'session_key', live: null })).toEqual({ needs: 'session' });
  });

  it('a key already prepared keeps its signer, whatever the session is now (the door stores the signer with the action)', () => {
    const asOwner = { role: 'owner' as const, address: OWNER };
    expect(chooseSigner('place_order', OWNER, sessionVenue, asOwner)).toEqual({ signer: asOwner });
    const asKey = { role: 'agent' as const, address: AGENT };
    expect(chooseSigner('place_order', OWNER, { tradesSignedBy: 'session_key', live: null }, asKey)).toEqual({ signer: asKey });
  });
});

const view = (agentAddress: string, state: SessionView['state'], extra: Partial<SessionView> = {}): SessionView => ({
  sessionId: 'fam.1',
  actionKey: 'session-key:u:v:fam.1',
  agentAddress,
  validUntil: '2026-11-25T10:00:00.000Z',
  state,
  replacedBy: null,
  refusal: null,
  ...extra,
});

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

const prepared = (over: { signed?: boolean; lastOutcome?: unknown; typedData?: unknown } = {}) => ({
  actionKey: 'session-key:u:v:fam.1',
  sessionId: 'fam.1',
  prepared: {
    venueId: 'hyperliquid-testnet',
    signer: { role: 'owner', address: OWNER },
    nonce: '1',
    venueClientOrderId: null,
    typedData: over.typedData ?? approveAgent(AGENT),
    digest: `0x${'cd'.repeat(32)}`,
  },
  reused: false,
  signed: over.signed ?? false,
  lastOutcome: over.lastOutcome ?? null,
});
const accepted = { definite: true, accepted: true, venueRef: null, order: null, asOf: '2026-11-25T02:00:00.000Z' } as const;

function deps(over: Partial<SessionStartDeps> = {}) {
  const d = {
    sessions: {
      start: vi.fn<SessionStartDeps['sessions']['start']>(async (_owner, agent) => ({
        ok: true,
        data: prepared({ typedData: approveAgent(agent) }),
      })),
    },
    submit: vi.fn<SessionStartDeps['submit']>(async () => ({ ok: true, data: { actionKey: 'k', outcome: accepted, readBack: null } })),
    sign: vi.fn<SessionStartDeps['sign']>(async () => ({ status: 'signed', signature: '0xsig' })),
    connect: vi.fn<SessionStartDeps['connect']>(async () => ({ ok: true })),
    userId: 'user-1',
    owner: OWNER,
    on: { venueId: 'hyperliquid-testnet', test: true },
    current: null as SessionView | null,
    held: null as HeldKey | null,
    hold: vi.fn<SessionStartDeps['hold']>(),
    forget: vi.fn<SessionStartDeps['forget']>(),
    store: memoryStorage(),
    make: () => `0x${'11'.repeat(32)}` as const,
  };
  return { ...d, ...over } as typeof d;
}

describe('starting a trading session', () => {
  it('a key svc-trade refuses as used before is forgotten, so the next press makes a new one', async () => {
    const d = deps({
      sessions: {
        start: vi.fn(async () => ({
          ok: false as const,
          reason: 'error' as const,
          code: 'trade.venue_session_key_reused',
          message: 'used',
        })),
      },
    });
    expect(await startSession(d)).toMatchObject({ kind: 'refused', code: 'trade.venue_session_key_reused' });
    expect(d.forget).toHaveBeenCalledTimes(1);
    expect(d.sign).not.toHaveBeenCalled();
  });

  it('an approval still out for the key this tab holds is the same key and the same approval: no fresh key', async () => {
    const d = deps({ current: view(AGENT, 'awaiting_signature'), held: live });
    await startSession(d);
    expect(d.hold).toHaveBeenCalledWith(live);
    expect(d.sessions.start).toHaveBeenCalledWith(OWNER, AGENT);
  });

  it('an approval sent with no answer, whose key this tab does not hold, is read back with no prompt and no new key', async () => {
    const d = deps({
      current: view(AGENT, 'approving'),
      held: null,
      sessions: { start: vi.fn(async () => ({ ok: true as const, data: prepared({ signed: true }) })) },
    });
    expect(await startSession(d)).toEqual({ kind: 'sent', answer: 'accepted', detail: null });
    expect(d.hold).not.toHaveBeenCalled();
    expect(d.sessions.start).toHaveBeenCalledWith(OWNER, AGENT);
    expect(d.sign).not.toHaveBeenCalled();
    expect(d.submit).toHaveBeenCalledWith('session-key:u:v:fam.1', expect.objectContaining({ signedBy: OWNER }));
  });

  // Catches: a renewal that lets go of the running key before the venue took the new one, so a declined prompt stops trading mid-position.
  it('a new session started while one runs keeps the running key until the venue took the new approval', async () => {
    const running = { current: view(AGENT, 'live'), held: live };
    const declined = deps({ ...running, sign: vi.fn(async () => ({ status: 'rejected' as const })) });
    expect(await startSession(declined)).toEqual({ kind: 'rejected' });
    expect([declined.hold.mock.calls.length, declined.store.getItem(`${DEVICE_SESSION_KEY_PREFIX}user-1`)]).toEqual([0, null]);
    const d = deps(running);
    d.submit.mockImplementation(async () => {
      expect(d.hold).not.toHaveBeenCalled();
      return { ok: true, data: { actionKey: 'k', outcome: accepted, readBack: null } };
    });
    expect(await startSession(d)).toMatchObject({ kind: 'sent', answer: 'accepted' });
    const next = d.hold.mock.calls[0]![0]!;
    expect(next.address).not.toBe(AGENT);
    expect(d.sessions.start).toHaveBeenCalledWith(OWNER, next.address);
  });

  // Catches: a wallet that lets somebody else's key trade, or signs for real money, because our service's answer was signed as it came.
  it.each([
    ['another key', () => approveAgent(OWNER)],
    ['the real-money network', (agent: string) => approveAgent(agent, { hyperliquidChain: 'Mainnet' })],
    ['a permission under another name', (agent: string) => approveAgent(agent, { agentName: 'someone-else' })],
    ['something that is no such permission', () => ({ domain: {}, types: {}, primaryType: 'Withdraw', message: {} })],
  ])('signs and sends nothing when it is asked for %s', async (_, typedData) => {
    const start = vi.fn<SessionStartDeps['sessions']['start']>(async (_owner, agent) => ({
      ok: true,
      data: prepared({ typedData: typedData(agent) }),
    }));
    const d = deps({ sessions: { start } });
    expect(await startSession(d)).toMatchObject({ kind: 'refused', code: NOT_WHAT_WAS_ASKED });
    expect([d.sign.mock.calls.length, d.submit.mock.calls.length]).toEqual([0, 0]);
  });

  it('a signed approval with a definite answer stands: nothing is signed or sent again', async () => {
    const d = deps({
      sessions: { start: vi.fn(async () => ({ ok: true as const, data: prepared({ signed: true, lastOutcome: accepted }) })) },
    });
    expect(await startSession(d)).toEqual({ kind: 'sent', answer: 'accepted', detail: null });
    expect(d.sign).not.toHaveBeenCalled();
    expect(d.submit).not.toHaveBeenCalled();
  });
});
