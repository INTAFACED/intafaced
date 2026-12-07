import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { add, parseAmount, sub, ZERO, type Amount } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  refuseTestVenueOutsideTest,
  type ApproveAgentIntent,
  type PlaceUserOrderIntent,
  type PreparedVenueAction,
  type UserVenueAccount,
  type UserVenueBalance,
  type VenueIntent,
} from '@intafaced/venue-contracts';
import { TestVenueSimulator, type SimMarketConfig } from './simulator.js';
import { defineUserVenueConformance, type ConformanceWallet } from './conformance.js';
import { buildTypedData, digestOf, type TestVenueTypedData } from './signing.js';

const a = parseAmount;

/** A TEST wallet with a fixed key derived from its name, so every run signs the same bytes. */
function testWallet(name: string, role: 'owner' | 'agent' = 'owner'): ConformanceWallet & { address: string } {
  const key = privateKeyToAccount(keccak256(toHex(`intafaced TEST wallet ${name}`)));
  const address = key.address.toLowerCase();
  return {
    address,
    signer: { role, address },
    async sign(prepared: PreparedVenueAction) {
      const typed = prepared.typedData as TestVenueTypedData;
      const signature = await key.signTypedData({
        domain: typed.domain,
        types: typed.types,
        primaryType: typed.primaryType,
        message: typed.message,
      });
      return { digest: prepared.digest, signature, signedBy: address };
    },
  };
}

const SPOT: SimMarketConfig = {
  symbol: 'BTC-USDC',
  kind: 'spot',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC', 'ALO'],
  marginModes: [],
  maxLeverageBps: null,
  tickSize: a('1'),
  lotSize: a('0.001'),
  makerFeeBps: { known: true, value: a('1') },
  takerFeeBps: { known: true, value: a('3.5') },
};

const PERP: SimMarketConfig = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  orderTypes: ['limit', 'market'],
  timeInForce: ['GTC', 'IOC'],
  marginModes: ['isolated'],
  maxLeverageBps: 200_000,
  tickSize: a('1'),
  lotSize: a('0.001'),
  makerFeeBps: { known: true, value: a('1.5') },
  takerFeeBps: { known: true, value: a('4.5') },
  maintenanceMarginRate: a('0.005'),
  markPrice: a('60000'),
};

function world() {
  let now = Date.UTC(2026, 10, 8, 12, 0, 0);
  const sim = new TestVenueSimulator({ clock: () => new Date(now), markets: [SPOT, PERP] });
  const wallet = testWallet('trader');
  const agent = testWallet('trader-agent', 'agent');
  const otherWallet = testWallet('maker');
  const trader: UserVenueAccount = { venueId: sim.venue.id, owner: wallet.address, subAccount: null };
  const other: UserVenueAccount = { venueId: sim.venue.id, owner: otherWallet.address, subAccount: null };
  const run = async (who: ConformanceWallet, account: UserVenueAccount, intent: VenueIntent) => {
    const prepared = await sim.prepare(account, who.signer, intent);
    const outcome = await sim.submit(prepared, await who.sign(prepared));
    now += 1000;
    return { prepared, outcome };
  };
  return { sim, wallet, agent, otherWallet, trader, other, run, tick: () => (now += 1000) };
}

function order(
  symbol: string,
  side: 'buy' | 'sell',
  price: string,
  amount: string,
  key: string,
  extra: Partial<PlaceUserOrderIntent> = {},
): PlaceUserOrderIntent {
  return {
    kind: 'place_order',
    symbol,
    side,
    type: 'limit',
    amount: a(amount),
    price: a(price),
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: key,
    builderFee: null,
    ...extra,
  };
}

function balanceOf(list: readonly UserVenueBalance[], asset: string): UserVenueBalance {
  return list.find((b) => b.asset === asset) ?? { asset, free: ZERO, locked: ZERO, total: ZERO };
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(VenueRefusalError);
    return (error as VenueRefusalError).refusal.code;
  }
  throw new Error('expected a refusal');
}

defineUserVenueConformance(
  {
    canLoseAnswers: true,
    dedupesClientIds: true,
    canSettleWithdrawals: true,
    perp: { symbol: 'BTC-PERP', quote: 'USDC', price: a('60000'), closePrice: a('61000'), size: a('0.1'), leverageBps: 100_000 },
    async setup() {
      const w = world();
      return {
        venue: w.sim,
        trader: { account: w.trader, wallet: w.wallet, agent: w.agent },
        other: { account: w.other, wallet: w.otherWallet },
        third: (() => {
          const wallet = testWallet('third');
          return { account: { venueId: w.sim.venue.id, owner: wallet.address, subAccount: null }, wallet };
        })(),
        spot: { symbol: 'BTC-USDC', base: 'BTC', quote: 'USDC', price: a('60000'), size: a('0.01') },
        async fund(account, asset, amount, ref) {
          w.sim.deposit(account, asset, amount, ref);
        },
        loseNextAnswer: () => {
          w.sim.switches.loseAnswers = 1;
        },
        settleWithdrawals: () => {
          w.sim.settleWithdrawals();
        },
        setVenueDown: (down) => {
          w.sim.switches.venueDown = down;
        },
      };
    },
  },
  { describe, it, expect: expect as never },
);

describe('TEST venue simulator: a booked deficit (J-campaigns-19 #5)', () => {
  it('reports a negative balance once per loss, and every other account still trades', async () => {
    const w = world();
    w.sim.deposit(w.other, 'USDC', a('50'), 'chain:o:deficit');
    expect(w.sim.bookDeficit(w.other, 'USDC', a('80'), 'loss:1')).toBe(true);
    expect(w.sim.bookDeficit(w.other, 'USDC', a('80'), 'loss:1')).toBe(false);
    expect(balanceOf((await w.sim.balances(w.other)).value, 'USDC')).toEqual({
      asset: 'USDC',
      free: a('-30'),
      locked: ZERO,
      total: a('-30'),
      lockedBy: { inOrders: ZERO, margin: ZERO, staked: ZERO },
    });
    // The deficit never enters the balances the simulator trades on, so its invariant holds and a submit still lands.
    w.sim.deposit(w.trader, 'USDC', a('100'), 'chain:t:deficit');
    const done = await w.run(w.wallet, w.trader, { kind: 'approve_builder_fee', builder: '0xb11de4', maxFeeBps: a('1') });
    expect(done.outcome).toMatchObject({ definite: true, accepted: true });
  });
});

describe('TEST venue simulator: J-cex-spot-01 at the venue', () => {
  it('#4 a deposit shows free 1,000 and used 0, and a replayed deposit event adds nothing', async () => {
    const w = world();
    expect(w.sim.deposit(w.trader, 'USDC', a('1000'), 'chain:0xabc:0')).toBe(true);
    expect(w.sim.deposit(w.trader, 'USDC', a('1000'), 'chain:0xabc:0')).toBe(false);
    const b = balanceOf((await w.sim.balances(w.trader)).value, 'USDC');
    expect(b).toEqual({
      asset: 'USDC',
      free: a('1000'),
      locked: ZERO,
      total: a('1000'),
      lockedBy: { inOrders: ZERO, margin: ZERO, staked: ZERO },
    });
  });

  it('#7–#8 a limit buy rests with the venue lock, a TEST sell fills it as maker with the venue fee and no builder fee, and a sell pays the builder fee', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:1');
    w.sim.deposit(w.other, 'BTC', a('1'), 'chain:o:1');
    await w.run(w.wallet, w.trader, { kind: 'approve_builder_fee', builder: '0xb11de4', maxFeeBps: a('1') });
    const buy = order('BTC-USDC', 'buy', '60000', '0.1', 'order:trader:desk:7', { builderFee: { builder: '0xb11de4', feeBps: a('0.5') } });
    const placed = await w.run(w.wallet, w.trader, buy);
    expect(placed.prepared.builderFee).toEqual({ builder: '0xb11de4', feeBps: a('0.5') });
    const open = (await w.sim.openOrders(w.trader)).value;
    expect(open.map((o) => [o.status, o.locked])).toEqual([['open', a('6000')]]);
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC')).toMatchObject({ free: a('94000'), locked: a('6000') });

    await w.run(w.otherWallet, w.other, order('BTC-USDC', 'sell', '60000', '0.1', 'order:maker:desk:8'));
    const fill = (await w.sim.fills(w.trader, new Date(0))).value[0]!;
    // A spot buy pays the venue's fee in the BTC it receives (maker 1 bps of 0.1 BTC = 0.00001) and no builder fee:
    // "builder codes do not apply to the buying side of spot trades" (Hyperliquid's builder-codes page; project-state #1888).
    expect([fill.role, fill.price, fill.amount, fill.venueFee, fill.builderFee, fill.feeAsset]).toEqual([
      'maker',
      a('60000'),
      a('0.1'),
      a('0.00001'),
      ZERO,
      'BTC',
    ]);
    const balances = (await w.sim.balances(w.trader)).value;
    expect(balanceOf(balances, 'USDC')).toMatchObject({ free: a('94000'), locked: ZERO });
    expect(balanceOf(balances, 'BTC').free).toBe(sub(a('0.1'), a('0.00001')));
    expect((await w.sim.orderByClientId(w.trader, placed.prepared.venueClientOrderId!)).value?.status).toBe('filled');

    // The sell side does pay it: the trader sells 0.05 BTC into a resting TEST bid, as taker, with the same builder fee.
    w.sim.deposit(w.other, 'USDC', a('10000'), 'chain:o:2');
    await w.run(w.otherWallet, w.other, order('BTC-USDC', 'buy', '60000', '0.05', 'order:maker:desk:8b'));
    await w.run(
      w.wallet,
      w.trader,
      order('BTC-USDC', 'sell', '60000', '0.05', 'order:trader:desk:8s', { builderFee: { builder: '0xb11de4', feeBps: a('0.5') } }),
    );
    const sold = (await w.sim.fills(w.trader, new Date(0))).value.find((f) => f.side === 'sell')!;
    // 0.05 × 60000 = 3000 USDC; builder 0.5 bps = 0.15 USDC, in the quote asset.
    expect([sold.builderFee, sold.feeAsset]).toEqual([a('0.15'), 'USDC']);
  });

  it('a spot buy that carries a builder fee needs no approval and pays none, since the venue charges none on a spot buy', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:nb');
    w.sim.deposit(w.other, 'BTC', a('1'), 'chain:o:nb');
    await w.run(w.otherWallet, w.other, order('BTC-USDC', 'sell', '60000', '0.01', 'order:o:nb'));
    const out = await w.run(
      w.wallet,
      w.trader,
      order('BTC-USDC', 'buy', '60000', '0.01', 'order:t:nb', { builderFee: { builder: '0xb11de4', feeBps: a('5') } }),
    );
    expect(out.outcome).toMatchObject({ definite: true, accepted: true });
    expect((await w.sim.fills(w.trader, new Date(0))).value[0]!.builderFee).toBe(ZERO);
  });

  it('#6 an order carrying more builder fee than the account approved is refused before signing', async () => {
    const w = world();
    // A spot sell: a spot buy carries no builder fee and so needs no approval (project-state #1888).
    w.sim.deposit(w.trader, 'BTC', a('1'), 'chain:t:6');
    expect(
      await refusal(
        w.sim.prepare(
          w.trader,
          w.wallet.signer,
          order('BTC-USDC', 'sell', '60000', '0.1', 'order:t:6', { builderFee: { builder: '0xb11de4', feeBps: a('0.5') } }),
        ),
      ),
    ).toBe('builder_fee_not_approved');
  });

  it('#9 a market buy fills inside its slippage limit and leaves nothing locked', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:9');
    w.sim.deposit(w.other, 'BTC', a('1'), 'chain:o:9');
    await w.run(w.otherWallet, w.other, order('BTC-USDC', 'sell', '60000', '0.05', 'order:maker:9'));
    const { outcome } = await w.run(
      w.wallet,
      w.trader,
      order('BTC-USDC', 'buy', '60100', '0.1', 'order:t:9', { type: 'market', timeInForce: 'IOC' }),
    );
    expect(outcome.definite && outcome.accepted && [outcome.order?.status, outcome.order?.filled]).toEqual(['canceled', a('0.05')]);
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC')).toMatchObject({ free: a('97000'), locked: ZERO });
    expect((await w.sim.openOrders(w.trader)).value).toEqual([]);
  });

  it('#12 an owner withdrawal shows pending then done, with its fee or "not known"', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('1000'), 'chain:t:12');
    const { prepared, outcome } = await w.run(w.wallet, w.trader, {
      kind: 'withdraw',
      asset: 'USDC',
      amount: a('10'),
      destination: w.wallet.address,
      withdrawalKey: 'withdraw:t:12',
    });
    expect(outcome.definite && outcome.accepted).toBe(true);
    expect((await w.sim.withdrawal(w.trader, prepared.nonce)).value).toMatchObject({
      status: 'pending',
      fee: { known: true, value: a('1') },
    });
    expect(w.sim.settleWithdrawals()).toBe(1);
    expect((await w.sim.withdrawal(w.trader, prepared.nonce)).value?.status).toBe('done');
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC').free).toBe(a('989'));

    w.sim.switches.withdrawalFee = { known: false };
    const second = await w.run(w.wallet, w.trader, {
      kind: 'withdraw',
      asset: 'USDC',
      amount: a('10'),
      destination: w.wallet.address,
      withdrawalKey: 'withdraw:t:12b',
    });
    expect((await w.sim.withdrawal(w.trader, second.prepared.nonce)).value?.fee).toEqual({ known: false });
  });

  it('a withdrawal from a sub-account is refused before signing', async () => {
    const w = world();
    const sub = { ...w.trader, subAccount: 'agent-1' };
    w.sim.deposit(sub, 'USDC', a('100'), 'chain:t:sub');
    expect(
      await refusal(
        w.sim.prepare(sub, w.wallet.signer, {
          kind: 'withdraw',
          asset: 'USDC',
          amount: a('10'),
          destination: w.wallet.address,
          withdrawalKey: 'withdraw:t:sub',
        }),
      ),
    ).toBe('not_offered');
  });

  it('a lost withdrawal answer is re-sent as the same signed bytes and withdraws once', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('1000'), 'chain:t:13');
    const prepared = await w.sim.prepare(w.trader, w.wallet.signer, {
      kind: 'withdraw',
      asset: 'USDC',
      amount: a('10'),
      destination: w.wallet.address,
      withdrawalKey: 'withdraw:t:13',
    });
    const signature = await w.wallet.sign(prepared);
    w.sim.switches.loseAnswers = 1;
    expect((await w.sim.submit(prepared, signature)).definite).toBe(false);
    const again = await w.sim.submit(prepared, signature);
    expect(again.definite && again.accepted).toBe(true);
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC').free).toBe(a('989'));
  });
});

describe('TEST venue simulator: J-cex-spot-01 #5 the public tape and candles', () => {
  it('every match is one print at the maker price with the taker side, newest first, and candles group them by interval', async () => {
    const w = world();
    expect((await w.sim.trades('BTC-USDC', 10)).value).toEqual([]);
    expect((await w.sim.candles('BTC-USDC', '1m', 10)).value).toEqual([]);
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:tape');
    w.sim.deposit(w.other, 'BTC', a('1'), 'chain:o:tape');
    await w.run(w.otherWallet, w.other, order('BTC-USDC', 'sell', '60000', '0.1', 'order:o:tape:1'));
    await w.run(w.otherWallet, w.other, order('BTC-USDC', 'sell', '60100', '0.1', 'order:o:tape:2'));
    // One buy that crosses both asks: two matches, two prints, each at its maker's price.
    await w.run(w.wallet, w.trader, order('BTC-USDC', 'buy', '60100', '0.15', 'order:t:tape:1'));
    const tape = (await w.sim.trades('BTC-USDC', 10)).value;
    expect(tape.map((p) => [p.price, p.amount, p.takerSide])).toEqual([
      [a('60100'), a('0.05'), 'buy'],
      [a('60000'), a('0.1'), 'buy'],
    ]);
    expect(new Set(tape.map((p) => p.tradeId)).size).toBe(2);
    expect((await w.sim.trades('BTC-USDC', 1)).value).toHaveLength(1);
    // A sell into a resting bid two minutes later: a print of its own, in a new 1m candle.
    for (let i = 0; i < 120; i += 1) w.tick();
    w.sim.deposit(w.other, 'USDC', a('10000'), 'chain:o:tape:2');
    await w.run(w.otherWallet, w.other, order('BTC-USDC', 'buy', '59900', '0.02', 'order:o:tape:3'));
    w.sim.deposit(w.trader, 'BTC', a('1'), 'chain:t:tape:2');
    await w.run(w.wallet, w.trader, order('BTC-USDC', 'sell', '59900', '0.02', 'order:t:tape:2'));
    expect((await w.sim.trades('BTC-USDC', 10)).value[0]).toMatchObject({ price: a('59900'), amount: a('0.02'), takerSide: 'sell' });
    const candles = (await w.sim.candles('BTC-USDC', '1m', 10)).value;
    expect(candles.map((c) => [c.openPrice, c.highPrice, c.lowPrice, c.closePrice, c.baseVolume])).toEqual([
      [a('60000'), a('60100'), a('60000'), a('60100'), a('0.15')],
      [a('59900'), a('59900'), a('59900'), a('59900'), a('0.02')],
    ]);
    expect(candles.every((c) => c.openAt.getTime() % 60_000 === 0)).toBe(true);
    // One 1h candle holds all three prints.
    expect((await w.sim.candles('BTC-USDC', '1h', 10)).value.map((c) => [c.openPrice, c.closePrice, c.baseVolume])).toEqual([
      [a('60000'), a('59900'), a('0.17')],
    ]);
    expect(await refusal(w.sim.trades('NOPE-USDC', 10))).toBe('unknown_market');
  });
});

describe('TEST venue simulator: J-derivatives-01 at the venue', () => {
  const perpOrder = (side: 'buy' | 'sell', price: string, size: string, key: string, extra: Partial<PlaceUserOrderIntent> = {}) =>
    order('BTC-PERP', side, price, size, key, extra);
  const tenX = { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 100_000, marginMode: 'isolated' } as const;

  it('#5 a margin mode the venue does not offer is refused, and nothing changes', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('1000'), 'chain:t:d5');
    expect(await refusal(w.sim.prepare(w.trader, w.wallet.signer, { ...tenX, marginMode: 'cross' }))).toBe('not_offered');
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC')).toMatchObject({ free: a('1000'), locked: ZERO });
  });

  it('#6 a perp order before any leverage is set is refused leverage_not_set, before signing', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('1000'), 'chain:t:d6');
    expect(await refusal(w.sim.prepare(w.trader, w.wallet.signer, perpOrder('buy', '60000', '0.01', 'order:t:d6')))).toBe(
      'leverage_not_set',
    );
    expect(await refusal(w.sim.prepare(w.trader, w.wallet.signer, { ...tenX, leverageBps: 250_000 }))).toBe('leverage_above_cap');
    expect(await refusal(w.sim.prepare(w.trader, w.wallet.signer, { ...tenX, leverageBps: 105_000 }))).toBe('not_offered');
    expect((await w.sim.leverage(w.trader, 'BTC-PERP')).value).toBeNull();
    await w.run(w.wallet, w.trader, tenX);
    expect((await w.sim.leverage(w.trader, 'BTC-PERP')).value).toEqual({
      symbol: 'BTC-PERP',
      leverageBps: 100_000,
      marginMode: 'isolated',
    });
  });

  it('#7 a time in force the venue does not offer is refused with no network write', async () => {
    const w = world();
    expect(
      await refusal(w.sim.prepare(w.trader, w.wallet.signer, perpOrder('buy', '60000', '0.01', 'order:t:d7', { timeInForce: 'ALO' }))),
    ).toBe('not_offered');
  });

  it('J-portfolio-01 #4: the venue splits its lock into orders, margin and stake, adding to locked exactly', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('1000'), 'chain:t:split');
    w.sim.deposit(w.other, 'USDC', a('100000'), 'chain:o:split');
    await w.run(w.wallet, w.trader, tenX);
    await w.run(w.otherWallet, w.other, tenX);
    await w.run(w.otherWallet, w.other, perpOrder('sell', '60000', '0.1', 'order:maker:split'));
    await w.run(w.wallet, w.trader, perpOrder('buy', '60000', '0.1', 'order:t:split:open'));
    await w.run(w.wallet, w.trader, order('BTC-USDC', 'buy', '50000', '0.001', 'order:t:split:rest'));
    expect(w.sim.testStake(w.trader, 'USDC', a('100'), 'stake:t:split')).toBe(true);
    // The same TEST stake again is taken once; a stake past free is refused and changes nothing.
    expect(w.sim.testStake(w.trader, 'USDC', a('100'), 'stake:t:split')).toBe(false);
    expect(() => w.sim.testStake(w.trader, 'USDC', a('100000'), 'stake:t:split:big')).toThrow(/more than free/);
    const usdc = balanceOf((await w.sim.balances(w.trader)).value, 'USDC');
    const rest = (await w.sim.openOrders(w.trader)).value.find((o) => o.symbol === 'BTC-USDC')!;
    expect(usdc.lockedBy).toEqual({ inOrders: rest.locked, margin: a('600'), staked: a('100') });
    expect(usdc.locked).toBe(add(add(rest.locked, a('600')), a('100')));
    expect(usdc.total).toBe(add(usdc.free, usdc.locked));
    await w.run(w.wallet, w.trader, { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'order:t:split:rest' });
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC').lockedBy).toEqual({
      inOrders: ZERO,
      margin: a('600'),
      staked: a('100'),
    });
  });

  it('#8–#10 opens one isolated long, reports it as the venue does, closes 40 percent then the rest', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('1000'), 'chain:t:d8');
    w.sim.deposit(w.other, 'USDC', a('100000'), 'chain:o:d8');
    await w.run(w.wallet, w.trader, tenX);
    await w.run(w.otherWallet, w.other, tenX);
    await w.run(w.otherWallet, w.other, perpOrder('sell', '60000', '0.1', 'order:maker:d8'));
    // A double press: the same intent twice is one order.
    const open = perpOrder('buy', '60000', '0.1', 'order:t:d8:open');
    await w.run(w.wallet, w.trader, open);
    await w.run(w.wallet, w.trader, open);
    let positions = (await w.sim.positions(w.trader)).value;
    expect(positions.map((p) => [p.side, p.size, p.entryPrice, p.margin, p.leverageBps, p.marginMode])).toEqual([
      ['long', a('0.1'), a('60000'), a('600'), 100_000, 'isolated'],
    ]);
    // Liquidation: 60000 − (600 − 0.5% × 6000) / 0.1 = 54300.
    expect(positions[0]!.liquidationPrice).toEqual({ known: true, value: a('54300') });
    // Taker 4.5 bps of 6,000 = 2.7.
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC')).toMatchObject({
      free: a('397.3'),
      locked: a('600'),
      total: a('997.3'),
    });

    w.sim.setMark('BTC-PERP', a('61000'));
    positions = (await w.sim.positions(w.trader)).value;
    expect(positions[0]!.unrealisedPnl).toBe(a('100'));

    // A second TEST trader, flat, rests the bid the closes sell into.
    const bidder = testWallet('bidder');
    const bidderAccount = { venueId: w.sim.venue.id, owner: bidder.address, subAccount: null };
    w.sim.deposit(bidderAccount, 'USDC', a('100000'), 'chain:b:d10');
    await w.run(bidder, bidderAccount, tenX);
    await w.run(bidder, bidderAccount, perpOrder('buy', '61000', '0.1', 'order:bidder:d10'));
    const close40 = perpOrder('sell', '61000', '0.04', 'order:t:d10:close1', { reduceOnly: true, timeInForce: 'IOC' });
    await w.run(w.wallet, w.trader, close40);
    await w.run(w.wallet, w.trader, close40); // the repeated close id is answered once
    await w.run(w.wallet, w.trader, perpOrder('sell', '61000', '0.06', 'order:t:d10:close2', { reduceOnly: true, timeInForce: 'IOC' }));
    expect((await w.sim.positions(w.trader)).value).toEqual([]);
    const closes = (await w.sim.fills(w.trader, new Date(0))).value.filter((f) => f.realisedPnl !== null);
    expect(closes.map((f) => f.realisedPnl)).toEqual([a('40'), a('60')]);
    // 397.3 + margin 600 + result 100 − taker fees at 4.5 bps on the closes (2,440 → 1.098; 3,660 → 1.647) = 1094.555
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC')).toMatchObject({ free: a('1094.555'), locked: ZERO });
  });
});

describe('TEST venue simulator: switches and labels', () => {
  it('is a TEST venue, refused outside APP_ENV dev or test', () => {
    const w = world();
    expect(w.sim.venue.proofLevel).toBe('simulator');
    expect(() => refuseTestVenueOutsideTest(w.sim.venue, 'test')).not.toThrow();
    expect(() => refuseTestVenueOutsideTest(w.sim.venue, 'prod')).toThrow(VenueRefusalError);
  });

  it('the TEST all-fills read lists the fills of every account since a time, each with its account, oldest first', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:af');
    w.sim.deposit(w.other, 'BTC', a('1'), 'chain:o:af');
    await w.run(w.wallet, w.trader, order('BTC-USDC', 'buy', '60000', '0.1', 'order:trader:all-fills'));
    await w.run(w.otherWallet, w.other, order('BTC-USDC', 'sell', '60000', '0.1', 'order:maker:all-fills'));
    const all = w.sim.testAllFills(new Date(0)).value;
    const mine = (await w.sim.fills(w.trader, new Date(0))).value;
    const theirs = (await w.sim.fills(w.other, new Date(0))).value;
    expect(all.map((x) => x.fill)).toEqual(expect.arrayContaining([...mine, ...theirs]));
    expect(all).toHaveLength(mine.length + theirs.length);
    expect(new Set(all.map((x) => x.owner))).toEqual(new Set([w.trader.owner.toLowerCase(), w.other.owner.toLowerCase()]));
    expect(all.every((x) => x.subAccount === null)).toBe(true);
    expect(w.sim.testAllFills(new Date(Date.now() + 60_000)).value).toEqual([]);
  });

  it('venue down refuses every call and changes nothing', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('1000'), 'chain:t:down');
    w.sim.switches.venueDown = true;
    expect(await refusal(w.sim.markets(null))).toBe('venue_down');
    expect(await refusal(w.sim.balances(w.trader))).toBe('venue_down');
    expect(await refusal(w.sim.prepare(w.trader, w.wallet.signer, order('BTC-USDC', 'buy', '60000', '0.01', 'order:t:down')))).toBe(
      'venue_down',
    );
    w.sim.switches.venueDown = false;
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC').free).toBe(a('1000'));
  });

  it('unlistPerpetuals leaves every perpetual out of the market list, and back when it is off', async () => {
    const w = world();
    const kinds = async () => (await w.sim.markets(null)).value.map((m) => m.kind);
    const before = await kinds();
    expect(before).toContain('perpetual');
    w.sim.switches.unlistPerpetuals = true;
    const unlisted = await kinds();
    expect(unlisted).not.toContain('perpetual');
    expect(unlisted).toEqual(before.filter((k) => k !== 'perpetual'));
    w.sim.switches.unlistPerpetuals = false;
    expect(await kinds()).toEqual(before);
  });

  it('an unpublished fee is reported as not known, never as 0', async () => {
    const sim = new TestVenueSimulator({ clock: () => new Date(0), markets: [{ ...SPOT, takerFeeBps: { known: false } }] });
    expect((await sim.markets(null)).value[0]!.takerFeeBps).toEqual({ known: false });
  });

  it('an order type the market does not offer is refused before signing', async () => {
    const sim = new TestVenueSimulator({ clock: () => new Date(0), markets: [{ ...SPOT, orderTypes: ['limit'] }] });
    const w = testWallet('x');
    const account = { venueId: sim.venue.id, owner: w.address, subAccount: null };
    expect(
      await refusal(
        sim.prepare(account, w.signer, order('BTC-USDC', 'buy', '60000', '0.01', 'order:x:1', { type: 'market', timeInForce: 'IOC' })),
      ),
    ).toBe('not_offered');
  });

  it('an agent the owner never approved, or revoked, is refused', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('1000'), 'chain:t:ag');
    const intent = order('BTC-USDC', 'buy', '50000', '0.01', 'order:t:ag');
    expect(await refusal(w.sim.prepare(w.trader, w.agent.signer, intent))).toBe('signer_not_authorised');
    await w.run(w.wallet, w.trader, { kind: 'approve_agent', agentAddress: w.agent.address, agentName: 'TEST bot', validUntil: null });
    await w.run(w.agent, w.trader, intent);
    await w.run(w.wallet, w.trader, { kind: 'revoke_agent', agentAddress: w.agent.address });
    expect(await refusal(w.sim.prepare(w.trader, w.agent.signer, order('BTC-USDC', 'buy', '50000', '0.01', 'order:t:ag2')))).toBe(
      'signer_not_authorised',
    );
  });

  it('a prepared action edited after signing is refused', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:edit');
    const prepared = await w.sim.prepare(w.trader, w.wallet.signer, order('BTC-USDC', 'buy', '50000', '0.01', 'order:t:edit'));
    const signature = await w.wallet.sign(prepared);
    const edited = { ...prepared, intent: { ...(prepared.intent as PlaceUserOrderIntent), amount: a('1') } };
    expect(await refusal(w.sim.submit(edited, signature))).toBe('signature_mismatch');
    expect((await w.sim.openOrders(w.trader)).value).toEqual([]);
  });

  it('a post-only order that would take is refused, and the lock is untouched', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:alo');
    w.sim.deposit(w.other, 'BTC', a('1'), 'chain:o:alo');
    await w.run(w.otherWallet, w.other, order('BTC-USDC', 'sell', '60000', '0.1', 'order:maker:alo'));
    const { outcome } = await w.run(w.wallet, w.trader, order('BTC-USDC', 'buy', '60000', '0.1', 'order:t:alo', { timeInForce: 'ALO' }));
    expect(outcome.definite && !outcome.accepted && outcome.refusal.code).toBe('venue_rejected');
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC')).toMatchObject({ free: a('100000'), locked: ZERO });
  });

  it('total always equals free plus locked across a busy run', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:inv');
    w.sim.deposit(w.other, 'BTC', a('1'), 'chain:o:inv');
    for (let i = 0; i < 5; i++) {
      await w.run(w.otherWallet, w.other, order('BTC-USDC', 'sell', String(60000 + i), '0.01', `order:maker:inv:${i}`));
      await w.run(w.wallet, w.trader, order('BTC-USDC', 'buy', String(59990 - i), '0.01', `order:t:inv:${i}`));
    }
    await w.run(w.wallet, w.trader, order('BTC-USDC', 'buy', '60010', '0.03', 'order:t:inv:x', { type: 'market', timeInForce: 'IOC' }));
    for (const who of [w.trader, w.other]) {
      for (const b of (await w.sim.balances(who)).value) expect(b.total).toBe(add(b.free, b.locked));
      const lockedByOrders = (await w.sim.openOrders(who)).value.reduce((s, o) => add(s, o.lockedAsset === 'USDC' ? o.locked : ZERO), ZERO);
      expect(balanceOf((await w.sim.balances(who)).value, 'USDC').locked).toBe(lockedByOrders);
    }
  });
});

describe('TEST venue simulator: review regressions', () => {
  const perp = (side: 'buy' | 'sell', price: string, size: string, key: string, extra: Partial<PlaceUserOrderIntent> = {}) =>
    order('BTC-PERP', side, price, size, key, extra);
  const tenX = { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 100_000, marginMode: 'isolated' } as const;

  it('recovers the signer over the typed data it rebuilt, not the client copy', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:r1');
    const big = await w.sim.prepare(w.trader, w.wallet.signer, order('BTC-USDC', 'buy', '50000', '1', 'order:t:r1'));
    const small = await w.sim.prepare(w.trader, w.wallet.signer, order('BTC-USDC', 'buy', '50000', '0.001', 'order:t:r1b'));
    const signedSmall = await w.wallet.sign(small);
    expect(await refusal(w.sim.submit({ ...big, typedData: small.typedData, digest: small.digest }, signedSmall))).toBe(
      'signature_mismatch',
    );
    // The wallet was shown (and signed) the small payload; the claim names the big digest, and the intent is big.
    expect(await refusal(w.sim.submit({ ...big, typedData: small.typedData }, { ...signedSmall, digest: big.digest }))).toBe(
      'signature_mismatch',
    );
    expect((await w.sim.openOrders(w.trader)).value).toEqual([]);
  });

  it('an agent revoked between prepare and submit is refused at submit', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:r10');
    await w.run(w.wallet, w.trader, { kind: 'approve_agent', agentAddress: w.agent.address, agentName: 'TEST bot', validUntil: null });
    const prepared = await w.sim.prepare(w.trader, w.agent.signer, order('BTC-USDC', 'buy', '50000', '0.01', 'order:t:r10'));
    await w.run(w.wallet, w.trader, { kind: 'revoke_agent', agentAddress: w.agent.address });
    const outcome = await w.sim.submit(prepared, await w.agent.sign(prepared));
    expect(outcome.definite && !outcome.accepted && outcome.refusal.code).toBe('signer_not_authorised');
    expect((await w.sim.openOrders(w.trader)).value).toEqual([]);
  });

  it('an agent past its validUntil is refused', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:r10b');
    await w.run(w.wallet, w.trader, {
      kind: 'approve_agent',
      agentAddress: w.agent.address,
      agentName: 'TEST bot',
      validUntil: new Date(Date.UTC(2026, 10, 8, 12, 0, 5)),
    });
    for (let i = 0; i < 10; i++) w.tick();
    expect(await refusal(w.sim.prepare(w.trader, w.agent.signer, order('BTC-USDC', 'buy', '50000', '0.01', 'order:t:r10b')))).toBe(
      'signer_not_authorised',
    );
  });

  it('a cross with this account own resting order cancels the resting one instead of crossing the book', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:r9');
    w.sim.deposit(w.trader, 'BTC', a('1'), 'chain:t:r9b');
    const sell = await w.run(w.wallet, w.trader, order('BTC-USDC', 'sell', '60000', '0.01', 'order:t:r9s'));
    await w.run(w.wallet, w.trader, order('BTC-USDC', 'buy', '60100', '0.01', 'order:t:r9b'));
    const cancelled = (await w.sim.orderByClientId(w.trader, sell.prepared.venueClientOrderId!)).value;
    expect(cancelled?.status).toBe('canceled');
    // The venue says why: its self-trade rule, so the orders room can name it (J-derivatives-04 #7).
    expect(cancelled?.cancelReason).toBe('self_trade');
    expect((await w.sim.fills(w.trader, new Date(0))).value).toEqual([]);
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'BTC')).toMatchObject({ free: a('1'), locked: ZERO });
  });

  it('on a perpetual, an opening order that crosses only its own resting opening order cancels it (self-trade) and rests; one that does not cross it is still refused', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:stp');
    await w.run(w.wallet, w.trader, tenX);
    const short = await w.run(w.wallet, w.trader, perp('sell', '70000', '0.01', 'order:t:stp-s'));
    const apart = await w.run(w.wallet, w.trader, perp('buy', '69000', '0.01', 'order:t:stp-apart'));
    expect(apart.outcome).toMatchObject({ accepted: false });
    const long = await w.run(w.wallet, w.trader, perp('buy', '70000', '0.01', 'order:t:stp-l'));
    expect(long.outcome).toMatchObject({ accepted: true });
    const cancelled = (await w.sim.orderByClientId(w.trader, short.prepared.venueClientOrderId!)).value;
    expect(cancelled).toMatchObject({ status: 'canceled', cancelReason: 'self_trade' });
    expect((await w.sim.orderByClientId(w.trader, long.prepared.venueClientOrderId!)).value?.status).toBe('open');
    expect((await w.sim.fills(w.trader, new Date(0))).value).toEqual([]);
  });

  it('an isolated loss stops at the margin released', async () => {
    const w = world();
    const bidder = testWallet('bidder-loss');
    const bidderAccount = { venueId: w.sim.venue.id, owner: bidder.address, subAccount: null };
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:r6');
    w.sim.deposit(w.other, 'USDC', a('100000'), 'chain:o:r6');
    w.sim.deposit(bidderAccount, 'USDC', a('100000'), 'chain:b:r6');
    for (const [who, acct] of [
      [w.wallet, w.trader],
      [w.otherWallet, w.other],
      [bidder, bidderAccount],
    ] as const)
      await w.run(who, acct, tenX);
    await w.run(w.otherWallet, w.other, perp('sell', '60000', '0.1', 'order:o:r6'));
    await w.run(w.wallet, w.trader, perp('buy', '60000', '0.1', 'order:t:r6'));
    const freeOpen = balanceOf((await w.sim.balances(w.trader)).value, 'USDC').free;
    await w.run(bidder, bidderAccount, perp('buy', '50000', '0.1', 'order:b:r6'));
    await w.run(w.wallet, w.trader, perp('sell', '50000', '0.1', 'order:t:r6c', { reduceOnly: true, timeInForce: 'IOC' }));
    const close = (await w.sim.fills(w.trader, new Date(0))).value.find((f) => f.realisedPnl !== null)!;
    expect(close.realisedPnl).toBe(a('-600'));
    // The margin (600) is gone and no more: free drops only by the close's taker fee (4.5 bps of 5,000 = 2.25).
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC')).toMatchObject({ free: sub(freeOpen, a('2.25')), locked: ZERO });
  });

  it('perp margin is posted at the fill price, and the lock covers the fees', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('602.7'), 'chain:t:r7');
    w.sim.deposit(w.other, 'USDC', a('100000'), 'chain:o:r7');
    await w.run(w.wallet, w.trader, tenX);
    await w.run(w.otherWallet, w.other, tenX);
    await w.run(w.otherWallet, w.other, perp('sell', '59000', '0.1', 'order:o:r7'));
    await w.run(w.wallet, w.trader, perp('buy', '60000', '0.1', 'order:t:r7', { type: 'market', timeInForce: 'IOC' }));
    const position = (await w.sim.positions(w.trader)).value[0]!;
    expect(position.margin).toBe(a('590'));
    // 602.7 locked; 590 margin and 2.655 taker fee taken; 10.045 back to free. Free never goes below zero.
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC')).toMatchObject({
      free: a('10.045'),
      locked: a('590'),
      total: a('600.045'),
    });
  });

  it('a reduce-only close larger than the position, or a resting one, is refused', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:r5');
    w.sim.deposit(w.other, 'USDC', a('100000'), 'chain:o:r5');
    await w.run(w.wallet, w.trader, tenX);
    await w.run(w.otherWallet, w.other, tenX);
    await w.run(w.otherWallet, w.other, perp('sell', '60000', '0.1', 'order:o:r5'));
    await w.run(w.wallet, w.trader, perp('buy', '60000', '0.1', 'order:t:r5'));
    const tooBig = await w.run(w.wallet, w.trader, perp('sell', '60000', '0.2', 'order:t:r5c', { reduceOnly: true, timeInForce: 'IOC' }));
    expect(tooBig.outcome.definite && !tooBig.outcome.accepted && tooBig.outcome.refusal.code).toBe('venue_rejected');
    expect(await refusal(w.sim.prepare(w.trader, w.wallet.signer, perp('sell', '61000', '0.1', 'order:t:r5r', { reduceOnly: true })))).toBe(
      'not_offered',
    );
    expect((await w.sim.positions(w.trader)).value.map((p) => [p.side, p.size])).toEqual([['long', a('0.1')]]);
  });

  it('an opening order against a position nets through zero: one fill closes it and opens the other side, the fee split by amount', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:r8');
    w.sim.deposit(w.other, 'USDC', a('100000'), 'chain:o:r8');
    await w.run(w.wallet, w.trader, tenX);
    await w.run(w.otherWallet, w.other, tenX);
    await w.run(w.otherWallet, w.other, perp('sell', '60000', '0.1', 'order:o:r8'));
    await w.run(w.wallet, w.trader, perp('buy', '60000', '0.1', 'order:t:r8'));
    // Both flip on one fill: the other's resting buy of 0.3 turns its short long, the trader's sell of 0.3 its long short.
    const makerFlip = await w.run(w.otherWallet, w.other, perp('buy', '61000', '0.3', 'order:o:r8f'));
    const before = balanceOf((await w.sim.balances(w.trader)).value, 'USDC').total;
    const takerFlip = await w.run(w.wallet, w.trader, perp('sell', '61000', '0.3', 'order:t:r8f', { timeInForce: 'IOC' }));
    expect((await w.sim.positions(w.trader)).value.map((p) => [p.side, p.size, p.entryPrice])).toEqual([['short', a('0.2'), a('61000')]]);
    expect((await w.sim.positions(w.other)).value.map((p) => [p.side, p.size, p.entryPrice])).toEqual([['long', a('0.2'), a('61000')]]);
    const [fill] = (await w.sim.fills(w.trader, new Date(0))).value.filter(
      (f) => f.venueClientOrderId === takerFlip.prepared.venueClientOrderId,
    );
    expect(fill).toMatchObject({ side: 'sell', amount: a('0.3'), price: a('61000'), realisedPnl: a('100') });
    const [makerFill] = (await w.sim.fills(w.other, new Date(0))).value.filter(
      (f) => f.venueClientOrderId === makerFlip.prepared.venueClientOrderId,
    );
    expect(makerFill?.realisedPnl).toBe(a('-100'));
    // The account's total moves by the closed part's result less the whole fill's fee; the new short's margin stays in it.
    const after = balanceOf((await w.sim.balances(w.trader)).value, 'USDC').total;
    expect(after).toBe(sub(add(before, a('100')), add(fill!.venueFee, fill!.builderFee)));
  });

  it('nonces keep rising when the clock stands still', async () => {
    const sim = new TestVenueSimulator({ clock: () => new Date(0), markets: [SPOT] });
    const w = testWallet('frozen');
    const account = { venueId: sim.venue.id, owner: w.address, subAccount: null };
    const seen = new Set<string>();
    for (let i = 0; i < 1200; i++)
      seen.add((await sim.prepare(account, w.signer, order('BTC-USDC', 'buy', '1', '0.001', `order:f:${i}`))).nonce);
    expect(seen.size).toBe(1200);
  });
});

describe('TEST venue simulator: council round 1 regressions', () => {
  const outcomeCode = async (p: Promise<{ definite: boolean } & Record<string, unknown>>) => {
    try {
      const r = (await p) as { definite: boolean; accepted?: boolean; refusal?: { code: string } };
      return r.definite ? (r.accepted ? 'accepted' : `refused:${r.refusal!.code}`) : 'not-definite';
    } catch (error) {
      return `threw:${(error as VenueRefusalError).refusal?.code ?? (error as Error).message}`;
    }
  };

  it('P1 a negative withdrawal is refused and creates nothing', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100'), 'chain:t:p1');
    const intent = {
      kind: 'withdraw',
      asset: 'USDC',
      amount: a('-1000'),
      destination: w.wallet.address,
      withdrawalKey: 'withdraw:t:p1',
    } as const;
    expect(await refusal(w.sim.prepare(w.trader, w.wallet.signer, intent))).toBe('venue_rejected');
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC').free).toBe(a('100'));
  });

  it('P2 a key claiming the owner role on someone else account is refused at submit', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('1000'), 'chain:t:p2');
    const attacker = w.otherWallet;
    const p = await w.sim.prepare(w.other, attacker.signer, {
      kind: 'withdraw',
      asset: 'USDC',
      amount: a('500'),
      destination: attacker.address,
      withdrawalKey: 'withdraw:x:p2',
    });
    const td = buildTypedData(w.sim.venue.id, w.trader, attacker.signer, p.intent, p.nonce);
    const forged = { ...p, account: w.trader, typedData: td, digest: digestOf(td) };
    expect(await outcomeCode(w.sim.submit(forged, await attacker.sign(forged)))).toBe('refused:signer_not_authorised');
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC').free).toBe(a('1000'));
  });

  it('P3 an approved agent that rewrites a cancel into a withdrawal is refused at submit', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('1000'), 'chain:t:p3');
    await w.run(w.wallet, w.trader, { kind: 'approve_agent', agentAddress: w.agent.address, agentName: 'TEST bot', validUntil: null });
    const p = await w.sim.prepare(w.trader, w.agent.signer, { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'order:x:p3' });
    const intent = {
      kind: 'withdraw',
      asset: 'USDC',
      amount: a('900'),
      destination: w.agent.address,
      withdrawalKey: 'withdraw:a:p3',
    } as const;
    const td = buildTypedData(w.sim.venue.id, w.trader, w.agent.signer, intent, p.nonce);
    const forged = { ...p, intent, venueClientOrderId: null, typedData: td, digest: digestOf(td) };
    expect(await outcomeCode(w.sim.submit(forged, await w.agent.sign(forged)))).toBe('refused:agent_not_permitted');
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC').free).toBe(a('1000'));
  });

  it('P4 an agent expiry is signed: changing it after signing is refused', async () => {
    const w = world();
    const p = await w.sim.prepare(w.trader, w.wallet.signer, {
      kind: 'approve_agent',
      agentAddress: w.agent.address,
      agentName: 'TEST bot',
      validUntil: new Date(Date.UTC(2026, 10, 9)),
    });
    expect((p.typedData as TestVenueTypedData).message.payload).toContain('2026-11-09T00:00:00.000Z');
    const signature = await w.wallet.sign(p);
    const edited = { ...p, intent: { ...(p.intent as ApproveAgentIntent), validUntil: new Date(Date.UTC(2100, 0, 1)) } };
    expect(await refusal(w.sim.submit(edited, signature))).toBe('signature_mismatch');
    expect((await w.sim.agents(w.trader)).value).toEqual([]);
  });

  it('P5 the client order id comes from the signed intent: a swapped id cancels the signed order, not another', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:p5');
    const A = await w.run(w.wallet, w.trader, order('BTC-USDC', 'buy', '50000', '0.01', 'order:t:p5a'));
    const B = await w.run(w.wallet, w.trader, order('BTC-USDC', 'buy', '50000', '0.01', 'order:t:p5b'));
    const p = await w.sim.prepare(w.trader, w.wallet.signer, { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'order:t:p5a' });
    await w.sim.submit({ ...p, venueClientOrderId: B.prepared.venueClientOrderId }, await w.wallet.sign(p));
    expect((await w.sim.openOrders(w.trader)).value.map((o) => o.venueClientOrderId)).toEqual([B.prepared.venueClientOrderId]);
    expect(A.prepared.venueClientOrderId).not.toBe(B.prepared.venueClientOrderId);
  });

  it('P5b the builder fee comes from the signed intent: dropping it from the prepared object changes nothing', async () => {
    const w = world();
    // A spot sell, because a spot buy pays no builder fee at all (project-state #1888).
    w.sim.deposit(w.trader, 'BTC', a('1'), 'chain:t:p5c');
    w.sim.deposit(w.other, 'USDC', a('100000'), 'chain:o:p5c');
    await w.run(w.wallet, w.trader, { kind: 'approve_builder_fee', builder: '0xb11de4', maxFeeBps: a('1') });
    await w.run(w.otherWallet, w.other, order('BTC-USDC', 'buy', '60000', '0.01', 'order:o:p5c'));
    const p = await w.sim.prepare(
      w.trader,
      w.wallet.signer,
      order('BTC-USDC', 'sell', '60000', '0.01', 'order:t:p5c', { builderFee: { builder: '0xb11de4', feeBps: a('1') } }),
    );
    await w.sim.submit({ ...p, builderFee: null }, await w.wallet.sign(p));
    // 0.01 × 60000 = 600 USDC at 1 bps = 0.06 USDC.
    expect((await w.sim.fills(w.trader, new Date(0))).value[0]!.builderFee).toBe(a('0.06'));
  });

  it('P6 a negative builder fee is refused, on the order and on the approval', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:p6');
    expect(
      await refusal(
        w.sim.prepare(
          w.trader,
          w.wallet.signer,
          order('BTC-USDC', 'buy', '60000', '0.01', 'order:t:p6', { builderFee: { builder: '0xb', feeBps: a('-5000') } }),
        ),
      ),
    ).toBe('venue_rejected');
    expect(
      await refusal(w.sim.prepare(w.trader, w.wallet.signer, { kind: 'approve_builder_fee', builder: '0xb', maxFeeBps: a('-1') })),
    ).toBe('venue_rejected');
  });

  it('P8 a refused order never cancels this account own resting order', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'BTC', a('1'), 'chain:t:p8');
    w.sim.deposit(w.trader, 'USDC', a('100'), 'chain:t:p8u');
    await w.run(w.wallet, w.trader, order('BTC-USDC', 'sell', '60000', '0.01', 'order:t:p8s'));
    const r = await w.run(w.wallet, w.trader, order('BTC-USDC', 'buy', '60000', '0.01', 'order:t:p8b'));
    expect(r.outcome.definite && !r.outcome.accepted && r.outcome.refusal.code).toBe('insufficient_balance');
    expect((await w.sim.openOrders(w.trader)).value.length).toBe(1);
  });

  it('P9 an unpublished trading fee is still charged and reported on the fill, while the market says not known', async () => {
    const sim = new TestVenueSimulator({ clock: () => new Date(0), markets: [{ ...SPOT, takerFeeBps: { known: false } }] });
    const buyer = testWallet('p9-buyer');
    const seller = testWallet('p9-seller');
    const b = { venueId: sim.venue.id, owner: buyer.address, subAccount: null };
    const s2 = { venueId: sim.venue.id, owner: seller.address, subAccount: null };
    sim.deposit(b, 'USDC', a('100000'), 'chain:b:p9');
    sim.deposit(s2, 'BTC', a('1'), 'chain:s:p9');
    for (const [who, acct, intent] of [
      [seller, s2, order('BTC-USDC', 'sell', '60000', '0.01', 'order:s:p9')],
      [buyer, b, order('BTC-USDC', 'buy', '60000', '0.01', 'order:b:p9')],
    ] as const) {
      const p = await sim.prepare(acct, who.signer, intent);
      await sim.submit(p, await who.sign(p));
    }
    expect((await sim.markets(null)).value[0]!.takerFeeBps).toEqual({ known: false });
    // The hidden taker fee is 5 bps of 0.01 BTC.
    expect((await sim.fills(b, new Date(0))).value[0]!.venueFee).toBe(a('0.000005'));
  });

  it('a reused nonce on a different action is answered not definite, never a definite refusal', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:nonce');
    const first = await w.sim.prepare(w.trader, w.wallet.signer, order('BTC-USDC', 'buy', '50000', '0.01', 'order:t:n1'));
    await w.sim.submit(first, await w.wallet.sign(first));
    const second = await w.sim.prepare(w.trader, w.wallet.signer, order('BTC-USDC', 'buy', '50000', '0.01', 'order:t:n2'));
    const td = buildTypedData(w.sim.venue.id, w.trader, w.wallet.signer, second.intent, first.nonce);
    const reused = { ...second, nonce: first.nonce, typedData: td, digest: digestOf(td) };
    expect(await w.sim.submit(reused, await w.wallet.sign(reused))).toEqual({ definite: false, reason: 'already_submitted' });
  });

  it('amend is refused at prepare, so the wallet is never asked', async () => {
    const w = world();
    expect(
      await refusal(
        w.sim.prepare(w.trader, w.wallet.signer, {
          kind: 'amend_order',
          symbol: 'BTC-USDC',
          venueClientOrderId: '0xam',
          amount: a('1'),
          price: a('1'),
        }),
      ),
    ).toBe('not_offered');
  });

  it('a failed withdrawal returns the amount and its fee', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('1000'), 'chain:t:wf');
    const { prepared } = await w.run(w.wallet, w.trader, {
      kind: 'withdraw',
      asset: 'USDC',
      amount: a('10'),
      destination: w.wallet.address,
      withdrawalKey: 'withdraw:t:wf',
    });
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC').free).toBe(a('989'));
    expect(w.sim.settleWithdrawals('failed')).toBe(1);
    expect((await w.sim.withdrawal(w.trader, prepared.nonce)).value?.status).toBe('failed');
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC').free).toBe(a('1000'));
  });

  it('money is conserved: deposits = free + locked + withdrawals + fees charged ± realised results, for every account', async () => {
    const w = world();
    const bidder = testWallet('bidder-cons');
    const bAcct = { venueId: w.sim.venue.id, owner: bidder.address, subAccount: null };
    const accounts = [
      [w.wallet, w.trader],
      [w.otherWallet, w.other],
      [bidder, bAcct],
    ] as const;
    for (const [, acct] of accounts) w.sim.deposit(acct, 'USDC', a('100000'), `chain:${acct.owner}:cons`);
    for (const [who, acct] of accounts)
      await w.run(who, acct, { kind: 'update_leverage', symbol: 'BTC-PERP', leverageBps: 100_000, marginMode: 'isolated' });
    await w.run(w.otherWallet, w.other, order('BTC-PERP', 'sell', '60000', '0.1', 'order:o:cons'));
    await w.run(w.wallet, w.trader, order('BTC-PERP', 'buy', '60000', '0.1', 'order:t:cons'));
    await w.run(bidder, bAcct, order('BTC-PERP', 'buy', '61000', '0.1', 'order:b:cons'));
    await w.run(w.wallet, w.trader, order('BTC-PERP', 'sell', '61000', '0.04', 'order:t:cons:c', { reduceOnly: true, timeInForce: 'IOC' }));
    await w.run(w.wallet, w.trader, {
      kind: 'withdraw',
      asset: 'USDC',
      amount: a('10'),
      destination: w.wallet.address,
      withdrawalKey: 'withdraw:t:cons',
    });
    for (const [, acct] of accounts) {
      const usdc = balanceOf((await w.sim.balances(acct)).value, 'USDC');
      expect(usdc.total).toBe(add(usdc.free, usdc.locked));
      const fills = (await w.sim.fills(acct, new Date(0))).value;
      const fees = fills.reduce((s3, f) => add(s3, add(f.venueFee, f.builderFee)), ZERO);
      const realised = fills.reduce((s3, f) => add(s3, f.realisedPnl ?? ZERO), ZERO);
      const withdrawn = acct === w.trader ? a('11') : ZERO; // 10 and its published fee of 1
      expect(add(add(usdc.total, add(fees, withdrawn)), sub(ZERO, realised))).toBe(a('100000'));
    }
  });
});

describe('TEST venue simulator: council round 2 regressions (every check runs again at submit)', () => {
  /** Sign `intent` by hand on the base action's nonce, as a caller that skipped prepare would. */
  async function forge(
    w: ReturnType<typeof world>,
    who: ConformanceWallet,
    account: UserVenueAccount,
    base: PreparedVenueAction,
    intent: VenueIntent,
  ) {
    const typedData = buildTypedData(w.sim.venue.id, account, who.signer, intent, base.nonce);
    const forged = { ...base, account, intent, typedData, digest: digestOf(typedData) };
    try {
      return await w.sim.submit(forged, await who.sign(forged));
    } catch (error) {
      return { thrown: (error as VenueRefusalError).refusal?.code ?? String(error) };
    }
  }
  const refusedCode = (o: unknown) => (o as { refusal?: { code: string } }).refusal?.code ?? (o as { thrown?: string }).thrown;

  it('Q1 a hand-built negative-amount order is refused and creates nothing', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100'), 'chain:t:q1');
    const base = await w.sim.prepare(w.trader, w.wallet.signer, order('BTC-USDC', 'buy', '60000', '0.001', 'order:t:q1'));
    expect(refusedCode(await forge(w, w.wallet, w.trader, base, order('BTC-USDC', 'buy', '60000', '-1', 'order:t:q1')))).toBe(
      'venue_rejected',
    );
    expect(balanceOf((await w.sim.balances(w.trader)).value, 'USDC')).toMatchObject({ free: a('100'), locked: ZERO });
  });

  it('Q2 a hand-built withdrawal from a sub-account is refused', async () => {
    const w = world();
    const sub = { ...w.trader, subAccount: 'sub-1' };
    w.sim.deposit(sub, 'USDC', a('100'), 'chain:t:q2');
    const base = await w.sim.prepare(w.trader, w.wallet.signer, {
      kind: 'withdraw',
      asset: 'USDC',
      amount: a('10'),
      destination: w.wallet.address,
      withdrawalKey: 'withdraw:t:q2',
    });
    expect(refusedCode(await forge(w, w.wallet, sub, base, base.intent))).toBe('not_offered');
    expect(balanceOf((await w.sim.balances(sub)).value, 'USDC').free).toBe(a('100'));
  });

  it('Q3 a hand-built 1000x leverage is refused', async () => {
    const w = world();
    const base = await w.sim.prepare(w.trader, w.wallet.signer, {
      kind: 'update_leverage',
      symbol: 'BTC-PERP',
      leverageBps: 100_000,
      marginMode: 'isolated',
    });
    expect(
      refusedCode(
        await forge(w, w.wallet, w.trader, base, {
          kind: 'update_leverage',
          symbol: 'BTC-PERP',
          leverageBps: 10_000_000,
          marginMode: 'isolated',
        }),
      ),
    ).toBe('leverage_above_cap');
    expect((await w.sim.leverage(w.trader, 'BTC-PERP')).value).toBeNull();
  });

  it('Q4 a hand-built zero-price order is refused', async () => {
    const w = world();
    w.sim.deposit(w.other, 'BTC', a('1'), 'chain:o:q4');
    await w.run(w.otherWallet, w.other, order('BTC-USDC', 'sell', '60000', '1', 'order:o:q4'));
    const base = await w.sim.prepare(w.trader, w.wallet.signer, order('BTC-USDC', 'buy', '60000', '0.001', 'order:t:q4'));
    expect(refusedCode(await forge(w, w.wallet, w.trader, base, order('BTC-USDC', 'buy', '0', '1', 'order:t:q4')))).toBe('venue_rejected');
    expect((await w.sim.fills(w.trader, new Date(0))).value).toEqual([]);
  });
});

describe('TEST venue simulator: council round 3 follow-ups', () => {
  it('a re-send of a live order after the builder approval was lowered answers with the order, not a refusal', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:r3');
    await w.run(w.wallet, w.trader, { kind: 'approve_builder_fee', builder: '0xb11de4', maxFeeBps: a('5') });
    const intent = order('BTC-USDC', 'buy', '50000', '0.01', 'order:t:r3', { builderFee: { builder: '0xb11de4', feeBps: a('5') } });
    const first = await w.run(w.wallet, w.trader, intent);
    await w.run(w.wallet, w.trader, { kind: 'approve_builder_fee', builder: '0xb11de4', maxFeeBps: a('1') });
    const typedData = buildTypedData(w.sim.venue.id, w.trader, w.wallet.signer, intent, `${first.prepared.nonce}9`);
    const resend = { ...first.prepared, nonce: `${first.prepared.nonce}9`, typedData, digest: digestOf(typedData) };
    const again = await w.sim.submit(resend, await w.wallet.sign(resend));
    expect(again.definite && again.accepted && again.order?.status).toBe('open');
    expect((await w.sim.openOrders(w.trader)).value.length).toBe(1);
  });

  it('the venue throws rather than ever report a balance below zero', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100'), 'chain:t:neg');
    // Reach past the venue's own checks, as only a bug could, and let the next action find it.
    const state = (w.sim as unknown as { accounts: Map<string, { balances: Map<string, { free: Amount }> }> }).accounts;
    for (const s2 of state.values()) s2.balances.get('USDC')!.free = a('-1');
    await expect(w.run(w.wallet, w.trader, { kind: 'approve_builder_fee', builder: '0xb11de4', maxFeeBps: a('1') })).rejects.toThrow(
      /TEST simulator invariant/,
    );
  });
});

describe('TEST venue simulator: candles depth, since filter and seeded history', () => {
  it('filters candles by since and returns up to 720 bars from seeded prints', async () => {
    const w = world();
    // Clock starts at 2026-11-08T12:00:00Z; seed 300 one-minute prints ending 1 minute ago.
    const baseMs = Date.UTC(2026, 10, 8, 7, 0, 0);
    const entries = Array.from({ length: 300 }, (_, i) => ({
      price: a(String(50000 + i)),
      amount: a('0.01'),
      takerSide: 'buy' as const,
      tradedAt: new Date(baseMs + i * 60_000),
    }));
    const added = w.sim.testSeedPrints('BTC-USDC', entries);
    expect(added).toBe(300);

    const all = (await w.sim.candles('BTC-USDC', '1m', 720)).value;
    expect(all.length).toBe(300);
    expect(all[0]!.openPrice).toBe(a('50000'));
    expect(all[all.length - 1]!.closePrice).toBe(a('50299'));

    const since = new Date(baseMs + 250 * 60_000);
    const tail = (await w.sim.candles('BTC-USDC', '1m', { limit: 720, since })).value;
    expect(tail.length).toBe(50);
    expect(tail[0]!.openAt.getTime()).toBe(since.getTime());
    expect(tail[0]!.openPrice).toBe(a('50250'));

    const older = (await w.sim.candles('BTC-USDC', '1m', { limit: 20, openBefore: since })).value;
    expect(older.map((c) => c.openPrice)).toEqual(Array.from({ length: 20 }, (_, i) => a(String(50230 + i))));
    expect((await w.sim.candles('BTC-USDC', '1m', { limit: 20, openBefore: new Date(baseMs) })).value).toEqual([]);
  });

  it('refuses future timestamps and non-positive values in testSeedPrints', () => {
    const w = world();
    const future = new Date(Date.UTC(2026, 10, 8, 12, 5, 0));
    expect(() => w.sim.testSeedPrints('BTC-USDC', [{ price: a('60000'), amount: a('0.01'), takerSide: 'buy', tradedAt: future }])).toThrow(
      /future/,
    );
    expect(() =>
      w.sim.testSeedPrints('BTC-USDC', [
        { price: a('0'), amount: a('0.01'), takerSide: 'buy', tradedAt: new Date(Date.UTC(2026, 10, 8, 11, 0, 0)) },
      ]),
    ).toThrow(/above zero/);
    expect(() =>
      w.sim.testSeedPrints('BTC-USDC', [
        { price: a('60000'), amount: a('-1'), takerSide: 'sell', tradedAt: new Date(Date.UTC(2026, 10, 8, 11, 0, 0)) },
      ]),
    ).toThrow(/above zero/);
  });
});

describe("TEST venue simulator: a spot market's day (spotDays, #12980)", () => {
  // Clock at 2026-11-08T12:00:00Z: the day is from 2026-11-07T12:00:00Z.
  const at = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 8, h, m, 0));
  const print = (price: string, amount: string, tradedAt: Date) => ({
    price: a(price),
    amount: a(amount),
    takerSide: 'buy' as const,
    tradedAt,
  });

  it("each spot market's high, low and volumes from its prints of the last 24 hours; a print before the day is not counted", async () => {
    const w = world();
    w.sim.testSeedPrints('BTC-USDC', [
      print('70000', '5', new Date(Date.UTC(2026, 10, 7, 11, 59, 0))),
      print('50000', '0.01', at(9)),
      print('51000', '0.02', at(11, 30)),
    ]);
    const read = await w.sim.spotDays();
    expect(read.value).toEqual([
      { symbol: 'BTC-USDC', highPrice: a('51000'), lowPrice: a('50000'), baseVolume: a('0.03'), volume: a('1520') },
    ]);
  });

  it('a market with no print in the day: zero volume, no high or low', async () => {
    const w = world();
    expect((await w.sim.spotDays()).value).toEqual([{ symbol: 'BTC-USDC', baseVolume: ZERO, volume: ZERO }]);
  });

  it('once a print from within the day has been let go, the day is not whole: no figures, never a part of one', async () => {
    const w = world();
    const many = Array.from({ length: 5_001 }, (_, i) => print('50000', '0.01', new Date(at(0).getTime() + i * 1_000)));
    w.sim.testSeedPrints('BTC-USDC', many);
    expect((await w.sim.spotDays()).value).toEqual([{ symbol: 'BTC-USDC' }]);
  });
});

describe('TEST venue simulator: market state guards & book sequence (J-cex-spot-14 #3-#8)', () => {
  it('enforces limit_only, closed spot session, opening window, higher-risk zone + cap, and monotonic book sequence', async () => {
    const w = world();
    w.sim.deposit(w.trader, 'USDC', a('100000'), 'chain:t:j14');
    w.sim.deposit(w.other, 'BTC', a('2'), 'chain:o:j14');

    // Sequence starts at >= 0 and bumps monotonically on resting place, cancel, and fill.
    const seq0 = (await w.sim.book('BTC-USDC', 5)).value.sequence ?? -1;
    expect(seq0).toBeGreaterThanOrEqual(0);
    await w.run(w.trader ? w.wallet : w.wallet, w.trader, order('BTC-USDC', 'buy', '50000', '0.01', 'order:t:seq1'));
    const seq1 = (await w.sim.book('BTC-USDC', 5)).value.sequence ?? -1;
    expect(seq1).toBeGreaterThan(seq0);
    await w.run(w.wallet, w.trader, { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'order:t:seq1' });
    const seq2 = (await w.sim.book('BTC-USDC', 5)).value.sequence ?? -1;
    expect(seq2).toBeGreaterThan(seq1);

    // limit_only: market order refused market_limit_only, limit accepted.
    w.sim.setMarketStatus('BTC-USDC', 'limit_only');
    expect(
      await refusal(
        w.sim.prepare(
          w.trader,
          w.wallet.signer,
          order('BTC-USDC', 'buy', '60000', '0.01', 'order:t:lo-m', { type: 'market', timeInForce: 'IOC' }),
        ),
      ),
    ).toBe('market_limit_only');
    const lim = await w.run(w.wallet, w.trader, order('BTC-USDC', 'buy', '50000', '0.01', 'order:t:lo-l'));
    expect(lim.outcome).toMatchObject({ definite: true, accepted: true });
    w.sim.setMarketStatus('BTC-USDC', 'trading');
    await w.run(w.wallet, w.trader, { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'order:t:lo-l' });

    // Closed spot session: refuses market_closed.
    w.sim.addMarket({
      ...SPOT,
      symbol: 'SES-USDC',
      baseAsset: 'SES',
      session: {
        homeMarket: 'TEST Hours',
        offHoursMode: 'closed',
        offHoursBand: '5%',
        reopensAfterMs: 3_600_000,
        closedRule: 'Orders are not queued while closed',
      },
    });
    w.sim.setSession('SES-USDC', 'closed');
    expect(await refusal(w.sim.prepare(w.trader, w.wallet.signer, order('SES-USDC', 'buy', '10', '1', 'order:t:closed')))).toBe(
      'market_closed',
    );
    w.sim.setSession('SES-USDC', 'open');

    // Opening window: refuses market order with opening_window, accepts limit.
    w.sim.addMarket({
      ...SPOT,
      symbol: 'WIN-USDC',
      baseAsset: 'WIN',
      openingWindowEndsAt: new Date(Date.UTC(2026, 10, 9, 12, 0, 0)),
    });
    expect(
      await refusal(
        w.sim.prepare(
          w.trader,
          w.wallet.signer,
          order('WIN-USDC', 'buy', '10', '1', 'order:t:win-m', { type: 'market', timeInForce: 'IOC' }),
        ),
      ),
    ).toBe('opening_window');
    expect((await w.run(w.wallet, w.trader, order('WIN-USDC', 'buy', '10', '1', 'order:t:win-l'))).outcome).toMatchObject({
      definite: true,
      accepted: true,
    });

    // Higher-risk zone with order cap: refuses market (higher_risk_zone), refuses over-cap limit (zone_cap_exceeded), accepts under-cap limit.
    w.sim.addMarket({
      ...SPOT,
      symbol: 'RSK-USDC',
      baseAsset: 'RSK',
      zone: 'higher_risk',
      zoneOrderCap: a('100'),
    });
    expect(
      await refusal(
        w.sim.prepare(
          w.trader,
          w.wallet.signer,
          order('RSK-USDC', 'buy', '10', '1', 'order:t:rsk-m', { type: 'market', timeInForce: 'IOC' }),
        ),
      ),
    ).toBe('higher_risk_zone');
    expect(await refusal(w.sim.prepare(w.trader, w.wallet.signer, order('RSK-USDC', 'buy', '10', '11', 'order:t:rsk-over')))).toBe(
      'zone_cap_exceeded',
    );
    expect((await w.run(w.wallet, w.trader, order('RSK-USDC', 'buy', '10', '5', 'order:t:rsk-ok'))).outcome).toMatchObject({
      definite: true,
      accepted: true,
    });
  });
});
