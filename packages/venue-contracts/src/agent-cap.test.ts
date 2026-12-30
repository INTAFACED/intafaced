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
  type PlaceUserOrderIntent,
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

function setup(world: Partial<World> = {}, opts: { marks?: Record<string, string>; withLeverage?: boolean } = {}) {
  const w: World = {
    balances: [{ asset: 'USDC', free: A('150'), locked: A('0'), total: A('150') }],
    openOrders: [],
    positions: [],
    leverageBps: null,
    ...world,
  };
  const raw = vi.fn(async (p: PreparedVenueAction): Promise<VenueSignature> => ({
    digest: p.digest,
    signature: '0xsig',
    signedBy: p.signer.address,
  }));
  const marks = (asset: string): MaybeKnown<Amount> =>
    opts.marks?.[asset] ? { known: true, value: A(opts.marks[asset]) } : { known: false };
  const signer = new CappedAgentSigner({
    sign: raw,
    venue: fakeVenue(w, opts.withLeverage ?? true),
    marks,
    bounds: OPEN_BOUNDS,
    priceMarks: ORDER_MARKS,
    now: () => T0,
  });
  return { w, raw, signer };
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

function restingOrder(
  key: string,
  symbol: string,
  amount: string,
  price: string,
  locked: string,
  extra: Partial<UserVenueOrder> = {},
): UserVenueOrder {
  return {
    venueOrderId: `v-${key}`,
    venueClientOrderId: venueClientOrderId('test-sim', key),
    symbol,
    side: 'buy',
    type: 'limit',
    timeInForce: 'GTC',
    price: A(price),
    amount: A(amount),
    filled: A('0'),
    remaining: A(amount),
    averagePrice: null,
    status: 'open',
    locked: A(locked),
    lockedAsset: 'USDC',
    reduceOnly: false,
    ...extra,
  };
}

describe('council round 1 (#7577): the ways past the cap it found', () => {
  const cap300: AgentCap = { ...cap, cap: A('300') };
  const rich = [{ asset: 'USDC', free: A('10000'), locked: A('0'), total: A('10000') }];

  it('blocker 1: an amend that raises a resting order is counted at its new size until settled, so a new order cannot use the old room', async () => {
    const { raw, signer } = setup({ balances: rich, openOrders: [restingOrder('order:agent-1:r1:1', 'ETH-USDC', '0.05', '2000', '100')] });
    await signer.sign(
      prepared({
        kind: 'amend_order',
        symbol: 'ETH-USDC',
        venueClientOrderId: venueClientOrderId('test-sim', 'order:agent-1:r1:1'),
        amount: A('0.1'),
        price: A('2000'),
      }),
      cap300,
    );
    const r = await refusal(signer.sign(prepared(buy('ETH-USDC', '0.1', '2000', 'order:agent-1:r1:2')), cap300));
    expect(r.code).toBe('agent_cap_exceeded');
    expect(r.detail).toContain('100 USDC of room');
    expect(raw).toHaveBeenCalledTimes(1);
  });

  it('blocker 2: a leverage cut signed after a perp order is judged with that order at the new leverage', async () => {
    const { raw, signer } = setup({ balances: rich, leverageBps: 200_000 });
    expect((await signer.sign(prepared(buy('BTC-PERP', '0.1', '60000', 'order:agent-1:l1:1')), cap300)).check.commitment).toBe(A('300'));
    const cut = await refusal(
      signer.sign(prepared({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 10_000, marginMode: 'isolated' }), cap300),
    );
    expect(cut.code).toBe('agent_cap_exceeded');
    expect(cut.detail).toContain('6000 USDC in use');
    await signer.sign(prepared({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 250_000, marginMode: 'isolated' }), cap300);
    expect(raw).toHaveBeenCalledTimes(2);
  });

  it('blocker 2: a leverage cut signed before a perp order makes the order count at the cut', async () => {
    const { raw, signer } = setup({ balances: rich, leverageBps: 200_000 });
    await signer.sign(prepared({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 10_000, marginMode: 'isolated' }), cap300);
    expect((await refusal(signer.sign(prepared(buy('BTC-PERP', '0.1', '60000', 'order:agent-1:l2:1')), cap300))).code).toBe(
      'agent_cap_exceeded',
    );
    expect(raw).toHaveBeenCalledTimes(1);
  });

  it('blocker 2: a leverage cut raises what an open position counts', async () => {
    const position: UserVenuePosition = {
      symbol: 'BTC-PERP',
      side: 'long',
      size: A('0.05'),
      entryPrice: A('60000'),
      markPrice: A('60000'),
      unrealisedPnl: A('0'),
      marginMode: 'cross',
      margin: A('150'),
      leverageBps: 200_000,
      liquidationPrice: { known: false },
    };
    const { raw, signer } = setup({ balances: rich, positions: [position], leverageBps: 200_000 });
    expect(
      (
        await refusal(
          signer.sign(prepared({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'cross' }), cap300),
        )
      ).code,
    ).toBe('agent_cap_exceeded');
    await signer.sign(prepared({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 100_000, marginMode: 'cross' }), cap300);
    expect(raw).toHaveBeenCalledTimes(1);
  });

  it("CI review: with no leverage read, a cut is judged from the position's own leverage, and an order counts at it", async () => {
    const position: UserVenuePosition = {
      symbol: 'BTC-PERP',
      side: 'long',
      size: A('0.05'),
      entryPrice: A('60000'),
      markPrice: A('60000'),
      unrealisedPnl: A('0'),
      marginMode: 'cross',
      margin: A('150'),
      leverageBps: 200_000,
      liquidationPrice: { known: false },
    };
    const { raw, signer } = setup({ balances: rich, positions: [position] }, { withLeverage: false });
    const cut = await refusal(
      signer.sign(prepared({ kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'cross' }), cap300),
    );
    expect(cut.code).toBe('agent_cap_exceeded');
    expect((await signer.sign(prepared(buy('BTC-PERP', '0.02', '60000', 'order:agent-1:ci:1')), cap300)).check.commitment).toBe(A('60'));
    expect(raw).toHaveBeenCalledTimes(1);
  });

  it('CI review (90f331273): a place re-signed smaller under a pending key keeps the larger reservation', async () => {
    const { raw, signer } = setup({ balances: rich });
    await signer.sign(prepared(buy('ETH-USDC', '0.1', '2000', 'order:agent-1:re:1')), cap300);
    await signer.sign(prepared(buy('ETH-USDC', '0.01', '2000', 'order:agent-1:re:1')), cap300);
    expect((await refusal(signer.sign(prepared(buy('ETH-USDC', '0.1', '2000', 'order:agent-1:re:2')), cap300))).code).toBe(
      'agent_cap_exceeded',
    );
    expect((await refusal(signer.sign(prepared(buy('ETH-USDC', '0.16', '2000', 'order:agent-1:re:1')), cap300))).code).toBe(
      'agent_cap_exceeded',
    );
    expect(raw).toHaveBeenCalledTimes(2);
  });

  it('should 3: a reduce-only spot buy still spends quote and is counted', async () => {
    const { raw, signer } = setup({ balances: rich });
    expect(
      (await refusal(signer.sign(prepared(buy('ETH-USDC', '10', '2000', 'order:agent-1:ro:1', { reduceOnly: true })), cap300))).code,
    ).toBe('agent_cap_exceeded');
    expect(raw).not.toHaveBeenCalled();
  });

  it('should 4: an amend naming another market than the resting order is refused', async () => {
    const { raw, signer } = setup({
      balances: rich,
      leverageBps: 500_000,
      openOrders: [restingOrder('order:agent-1:am2:1', 'ETH-USDC', '0.02', '2000', '40')],
    });
    const r = await refusal(
      signer.sign(
        prepared({
          kind: 'amend_order',
          symbol: 'BTC-PERP',
          venueClientOrderId: venueClientOrderId('test-sim', 'order:agent-1:am2:1'),
          amount: A('1'),
          price: A('2000'),
        }),
        cap300,
      ),
    );
    expect(r.code).toBe('unknown_order');
    expect(raw).not.toHaveBeenCalled();
  });

  it('should 5: a resting perp order the venue reports with no lock still counts its margin', async () => {
    const { raw, signer } = setup({
      balances: rich,
      leverageBps: 100_000,
      openOrders: [restingOrder('order:agent-1:z:1', 'BTC-PERP', '0.04', '60000', '0')],
    });
    const r = await refusal(signer.sign(prepared(buy('BTC-PERP', '0.02', '60000', 'order:agent-1:z:2')), cap300));
    expect(r.code).toBe('agent_cap_exceeded');
    expect(r.detail).toContain('60 USDC of room');
    expect(raw).not.toHaveBeenCalled();
  });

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

describe('an entry that is signed together with its stop', () => {
  const withStop = (amount: string, exit: Partial<PlaceUserOrderIntent> = {}): VenueIntent => {
    const entry = placed(buy('BTC-PERP', amount, '60000', 'algo:order:r:1:open:entry', { type: 'market', timeInForce: 'IOC' }));
    const stop: PlaceUserOrderIntent = {
      ...entry,
      side: 'sell',
      price: A('53100'),
      reduceOnly: true,
      trigger: { price: A('59000'), source: 'mark', role: 'stop_loss' },
      parentClientOrderKey: entry.clientOrderKey,
      clientOrderKey: 'algo:order:r:1:open:stop_loss',
      ...exit,
    };
    return { kind: 'place_orders', actionKey: 'algo:order:r:1:open', orders: [entry, stop] };
  };
  const placed = (intent: VenueIntent): PlaceUserOrderIntent => {
    if (intent.kind !== 'place_order') throw new Error('an order was asked for');
    return intent;
  };

  // Catches: an agent that gets past its cap with a stop beside the entry, or that signs only half of what is sent.
  it('is judged like the entry alone, and signed whole', async () => {
    const { signer, raw } = setup();
    const refused = await refusal(signer.sign(prepared(withStop('0.004')), cap));
    expect(refused.code).toBe('agent_cap_exceeded');
    expect(raw).not.toHaveBeenCalled();
    const both = prepared(withStop('0.003'));
    expect((await signer.sign(both, cap)).check.commitment).toBe(A('180'));
    expect(raw).toHaveBeenCalledExactlyOnceWith(both);
  });

  // Catches: a second order that opens something, signed in the shadow of the first.
  it('is signed only when everything beside the entry closes that entry', async () => {
    const others: Partial<PlaceUserOrderIntent>[] = [
      { reduceOnly: false },
      { side: 'buy' },
      { amount: A('0.01') },
      { symbol: 'ETH-USDC' },
      { trigger: undefined },
      { parentClientOrderKey: undefined },
    ];
    for (const other of others) {
      const { signer, raw } = setup();
      const refused = await refusal(signer.sign(prepared(withStop('0.001', other)), cap));
      expect(refused.code).toBe('agent_outside_capped_account');
      expect(raw).not.toHaveBeenCalled();
    }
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
