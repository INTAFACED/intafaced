import { describe, expect, it, vi } from 'vitest';
import { parseAmount, type Amount } from '@intafaced/ledger-client/money';
import {
  AgentCapError,
  CappedAgentSigner,
  VenueRefusalError,
  assertAgentCapWithinCeiling,
  assertAgentFundingWithinCap,
  venueClientOrderId,
  type AgentCap,
  type AgentDrainBounds,
  type AgentCapVenue,
  type MaybeKnown,
  type PendingAgentOrder,
  type PreparedVenueAction,
  type UserVenueAccount,
  type UserVenueBalance,
  type UserVenueMarket,
  type UserVenueOrder,
  type UserVenuePosition,
  type VenueIntent,
  type VenueSignature,
  type VenueSigner,
} from './index.js';

const A = (s: string): Amount => parseAmount(s);
const T0 = new Date('2026-11-08T19:00:00Z');
const sub: UserVenueAccount = { venueId: 'test-sim', owner: '0xowner', subAccount: '0xsub1' };
const agent: VenueSigner = { role: 'agent', address: '0xagent' };
const cap: AgentCap = { account: sub, agentAddress: '0xagent', asset: 'USDC', cap: A('200'), validUntil: null, revokedAt: null };

const OPEN_BOUNDS: AgentDrainBounds = {
  maxOrderNotional: A('1000000000'),
  worstPriceBps: A('9999'),
  markets: ['ETH-USDC', 'BTC-PERP', 'SOL-USDT'],
};
const ORDER_MARKS = (asset: string): MaybeKnown<Amount> => ({
  known: true,
  value: A(asset === 'BTC' ? '60000' : asset === 'ETH' ? '2000' : '1'),
});

const market = (symbol: string, kind: 'spot' | 'perpetual', base: string): UserVenueMarket => ({
  symbol,
  kind,
  baseAsset: base,
  quoteAsset: 'USDC',
  marginBalance: kind === 'perpetual' ? 'USDC' : null,
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC', 'ALO'],
  marginModes: kind === 'spot' ? [] : ['cross', 'isolated'],
  maxLeverageBps: kind === 'spot' ? null : 200_000,
  tickSize: A('0.01'),
  lotSize: A('0.0001'),
  makerFeeBps: { known: false },
  takerFeeBps: { known: false },
  status: null,
  maxOrderQty: null,
  maxOrderNotional: null,
  minOrderNotional: null,
  priceBandBps: null,
  maxOpenOrders: null,
  builderFeeCapBps: { known: false },
  listedBy: { known: false },
  oracleRule: { known: false },
  markRule: { known: false },
  tradingHours: { known: false },
  feed: { known: false },
  session: { known: false },
  marginAccount: { known: false },
  openInterest: { known: false },
  lastEvent: { known: false },
  contractSize: { known: false },
  mark: { known: false },
  funding: { known: false },
});

interface World {
  balances: UserVenueBalance[];
  openOrders: UserVenueOrder[];
  positions: UserVenuePosition[];
  leverageBps: number | null;
}

function fakeVenue(world: World, withLeverage = true): AgentCapVenue {
  const asOf = <T>(value: T) => Promise.resolve({ venueId: 'test-sim', value, asOf: T0 });
  const venue: AgentCapVenue = {
    markets: () =>
      asOf([
        market('ETH-USDC', 'spot', 'ETH'),
        market('BTC-PERP', 'perpetual', 'BTC'),
        { ...market('SOL-USDT', 'spot', 'SOL'), quoteAsset: 'USDT' },
      ]),
    balances: () => asOf(world.balances),
    openOrders: () => asOf(world.openOrders),
    positions: () => asOf(world.positions),
  };
  if (withLeverage) {
    venue.leverage = () => asOf(world.leverageBps === null ? null : { leverageBps: world.leverageBps });
  }
  return venue;
}

let nonce = 0;
function prepared(intent: VenueIntent, opts: { account?: UserVenueAccount; signer?: VenueSigner } = {}): PreparedVenueAction {
  nonce += 1;
  const account = opts.account ?? sub;
  const cloid =
    'venueClientOrderId' in intent
      ? intent.venueClientOrderId
      : 'clientOrderKey' in intent
        ? venueClientOrderId('test-sim', intent.clientOrderKey)
        : null;
  return {
    venueId: 'test-sim',
    account,
    signer: opts.signer ?? agent,
    intent,
    nonce: String(nonce),
    venueClientOrderId: cloid,
    typedData: { nonce },
    digest: `0xdigest${nonce}`,
    builderFee: null,
    preparedAt: T0,
  };
}

function buy(
  symbol: string,
  amount: string,
  price: string,
  key: string,
  extra: Partial<Extract<VenueIntent, { kind: 'place_order' }>> = {},
): VenueIntent {
  return {
    kind: 'place_order',
    symbol,
    side: 'buy',
    type: 'limit',
    amount: A(amount),
    price: A(price),
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: key,
    builderFee: null,
    ...extra,
  };
}

async function refusal(promise: Promise<unknown>): Promise<{ code: string; detail: string }> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(VenueRefusalError);
    return (error as VenueRefusalError).refusal;
  }
  throw new Error('expected a VenueRefusalError, the action was signed');
}

describe('council round 1 (#7577): the ways past the cap it found', () => {
  it('#12651: counts durable pending orders and leverage cuts from the pending loader, without double-counting in-memory reservations', async () => {
    const w: World = {
      balances: [{ asset: 'USDC', free: A('350'), locked: A('0'), total: A('350') }],
      openOrders: [],
      positions: [],
      leverageBps: 20_000,
    };
    const raw = vi.fn(async (p: PreparedVenueAction): Promise<VenueSignature> => ({
      digest: p.digest,
      signature: '0xsig',
      signedBy: p.signer.address,
    }));
    let storedOrders = new Map<string, PendingAgentOrder[]>([
      ['0xstored-perp', [{ symbol: 'BTC-PERP', side: 'buy', reduceOnly: false, notional: A('300') }]],
    ]);
    let storedLeverage: { readonly symbol: string; readonly leverageBps: number }[] = [];
    const signer = new CappedAgentSigner({
      sign: raw,
      venue: fakeVenue(w, true),
      marks: () => ({ known: false }),
      bounds: OPEN_BOUNDS,
      priceMarks: ORDER_MARKS,
      pending: async () => ({ orders: storedOrders, leverage: storedLeverage }),
      now: () => T0,
    });

    const r1 = await refusal(signer.sign(prepared(buy('ETH-USDC', '0.03', '2000', 'order:agent-1:p:1')), cap));
    expect(r1.code).toBe('agent_cap_exceeded');
    expect(r1.detail).toContain('50 USDC of room');
    expect(raw).not.toHaveBeenCalled();

    storedLeverage = [{ symbol: 'BTC-PERP', leverageBps: 10_000 }];
    const r2 = await refusal(signer.sign(prepared(buy('ETH-USDC', '0.01', '2000', 'order:agent-1:p:2')), cap));
    expect(r2.code).toBe('agent_cap_exceeded');
    expect(r2.detail).toContain('0 USDC of room');
    expect(raw).not.toHaveBeenCalled();

    storedOrders = new Map();
    storedLeverage = [];
    const p3 = prepared(buy('ETH-USDC', '0.05', '2000', 'order:agent-1:p:3'));
    const ok = await signer.sign(p3, cap);
    expect(ok.check.inUse).toBe(A('0'));
    storedOrders = new Map([[p3.venueClientOrderId!, [{ symbol: 'ETH-USDC', side: 'buy', reduceOnly: false, notional: A('100') }]]]);
    const ok2 = await signer.sign(prepared(buy('ETH-USDC', '0.05', '2000', 'order:agent-1:p:4')), cap);
    expect(ok2.check.inUse).toBe(A('100'));
    expect(ok2.check.room).toBe(A('100'));
    expect(raw).toHaveBeenCalledTimes(2);
  });

  it('#12651: fails closed when the durable pending loader throws', async () => {
    const w: World = {
      balances: [{ asset: 'USDC', free: A('350'), locked: A('0'), total: A('350') }],
      openOrders: [],
      positions: [],
      leverageBps: null,
    };
    const raw = vi.fn();
    const signer = new CappedAgentSigner({
      sign: raw,
      venue: fakeVenue(w),
      marks: () => ({ known: false }),
      bounds: OPEN_BOUNDS,
      priceMarks: ORDER_MARKS,
      pending: async () => {
        throw new Error('store unavailable');
      },
      now: () => T0,
    });
    await expect(signer.sign(prepared(buy('ETH-USDC', '0.01', '2000', 'order:agent-1:p:err')), cap)).rejects.toThrow('store unavailable');
    expect(raw).not.toHaveBeenCalled();
  });
});

describe('the funding cap and the owner ceiling (J-agents-21 steps 1, 4, 5)', () => {
  function capError(fn: () => void): AgentCapError {
    try {
      fn();
    } catch (error) {
      expect(error).toBeInstanceOf(AgentCapError);
      return error as AgentCapError;
    }
    throw new Error('expected an AgentCapError');
  }

  it('a blank ceiling refuses every cap; a cap above the ceiling is refused naming it', () => {
    expect(capError(() => assertAgentCapWithinCeiling(A('200'), null, 'USDC')).code).toBe('agents.account_ceiling_unset');
    const above = capError(() => assertAgentCapWithinCeiling(A('600'), A('500'), 'USDC'));
    expect(above.code).toBe('agents.account_cap_above_ceiling');
    expect(above.room).toBe(A('500'));
    expect(capError(() => assertAgentCapWithinCeiling(A('0'), A('500'), 'USDC')).code).toBe('agents.account_cap_invalid');
    assertAgentCapWithinCeiling(A('500'), A('500'), 'USDC');
  });

  it('funding 150 then 100 more on a 200 cap is refused naming 50 of room; moves out give room back', () => {
    assertAgentFundingWithinCap(cap, A('0'), A('0'), A('150'));
    const e = capError(() => assertAgentFundingWithinCap(cap, A('150'), A('0'), A('100')));
    expect(e.code).toBe('agents.account_cap_exceeded');
    expect(e.room).toBe(A('50'));
    expect(e.detail).toContain('50 USDC of room');
    assertAgentFundingWithinCap(cap, A('150'), A('0'), A('50'));
    assertAgentFundingWithinCap(cap, A('150'), A('100'), A('150'));
    const out = capError(() => assertAgentFundingWithinCap(cap, A('200'), A('1200'), A('201')));
    expect(out.room).toBe(A('200'));
    expect(capError(() => assertAgentFundingWithinCap(cap, A('0'), A('0'), A('-1'))).code).toBe('agents.account_cap_invalid');
  });
});
