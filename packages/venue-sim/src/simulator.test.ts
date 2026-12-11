import { describe, expect, it } from 'vitest';
import { keccak256, toHex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { add, parseAmount, ZERO } from '@intafaced/ledger-client/money';
import { VenueRefusalError, type PlaceUserOrderIntent, type PreparedVenueAction, type UserVenueAccount, type UserVenueBalance, type VenueIntent } from '@intafaced/venue-contracts';
import { TestVenueSimulator, type SimMarketConfig } from './simulator.js';
import { defineUserVenueConformance, type ConformanceWallet } from './conformance.js';
import { type TestVenueTypedData } from './signing.js';

const a = parseAmount;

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
    await w.run(w.wallet, w.trader, order('BTC-USDC', 'buy', '60100', '0.15', 'order:t:tape:1'));
    const tape = (await w.sim.trades('BTC-USDC', 10)).value;
    expect(tape.map((p) => [p.price, p.amount, p.takerSide])).toEqual([
      [a('60100'), a('0.05'), 'buy'],
      [a('60000'), a('0.1'), 'buy'],
    ]);
    expect(new Set(tape.map((p) => p.tradeId)).size).toBe(2);
    expect((await w.sim.trades('BTC-USDC', 1)).value).toHaveLength(1);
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

});






describe('TEST venue simulator: candles depth, since filter and seeded history', () => {
  it('filters candles by since and returns up to 720 bars from seeded prints', async () => {
    const w = world();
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
});

describe("TEST venue simulator: a spot market's day (spotDays, #12980)", () => {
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

    const seq0 = (await w.sim.book('BTC-USDC', 5)).value.sequence ?? -1;
    expect(seq0).toBeGreaterThanOrEqual(0);
    await w.run(w.trader ? w.wallet : w.wallet, w.trader, order('BTC-USDC', 'buy', '50000', '0.01', 'order:t:seq1'));
    const seq1 = (await w.sim.book('BTC-USDC', 5)).value.sequence ?? -1;
    expect(seq1).toBeGreaterThan(seq0);
    await w.run(w.wallet, w.trader, { kind: 'cancel_order', symbol: 'BTC-USDC', clientOrderKey: 'order:t:seq1' });
    const seq2 = (await w.sim.book('BTC-USDC', 5)).value.sequence ?? -1;
    expect(seq2).toBeGreaterThan(seq1);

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
