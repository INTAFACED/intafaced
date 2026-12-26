import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RealFunding } from '@intafaced/address-reader';
import { ZERO, type Amount } from '@intafaced/ledger-client/money';
import { withdrawalAssetOf, type VenueIntent } from '@intafaced/venue-contracts';
import type { RealHistory } from './engine.js';
import { a, BTC, COINS, f, market, money, person, positionOf, send, world, type Person, type World } from './practice.testkit.js';
import { ratesOfMany, type RatesByMarket } from './rates.js';
import { PracticeStore } from './store.js';
import { PracticeVenue } from './venue.js';

const HOUR = Date.parse('2026-12-22T11:00:00Z');
const ann = person('owes');
const open: World[] = [];
afterEach(() => open.splice(0).forEach((w) => w.close()));

/** The prices of now, with the rate the exchange expects for this hour. */
const live = (w: World, price: string, expected: string | null = null, coin = 'BTC') => {
  w.book(coin, { bid: price, ask: price });
  const nothing = { dayOpen: null, openInterest: null, dayBaseVolume: null, dayVolume: null };
  w.venue.onPrices({ coin, mark: price, oracle: price, funding: expected, ...nothing });
};
const isolated = (symbol: string, x: number): VenueIntent => ({
  kind: 'update_leverage',
  symbol,
  leverageBps: x * 10_000,
  marginMode: 'isolated',
});
const takesOut = (amount: string): VenueIntent => ({
  kind: 'withdraw',
  asset: withdrawalAssetOf({}, 'USDC'),
  amount: a(amount),
  destination: `0x${'c0'.repeat(20)}`,
  withdrawalKey: `owed:out:${amount}`,
});
const closes = (amount: string, price: string) => market('sell', { amount, price, reduceOnly: true });

/** 0.1 BTC long from 100,000, and the hour strikes while the exchange expects 0.01% of it. */
async function owing(mode: 'isolated' | 'cross', x = 20): Promise<World> {
  const w = world();
  open.push(w);
  live(w, '100000', '0.0001');
  if (mode === 'isolated') await send(w, ann, isolated(BTC, x));
  expect(await send(w, ann, market('buy', { amount: '0.1', price: '101000' }))).toMatchObject({ accepted: true });
  w.now = HOUR - 60;
  live(w, '100000', '0.0001');
  w.now = HOUR;
  w.venue.tick();
  await w.venue.settleFunding();
  return w;
}
const publish = async (w: World, rate: string) => {
  w.rates.push({ timeMs: HOUR + 36, rate, premium: null });
  w.now += 1;
  await w.venue.settleFunding();
};
const hoursOf = async (w: World, who: Person = ann) =>
  (await w.venue.fundingPayments(who.account, new Date(0))).value.map((p) => [p.symbol, p.periodAt.getTime(), f(p.amount)]);
const summary = async (w: World) => (await w.venue.accountSummary(ann.account)).value;
const entriesOf = async (w: World, like: string): Promise<string[]> => {
  const db = new DatabaseSync(await w.copy(), { readOnly: true });
  try {
    const rows = db.prepare('SELECT ref, amount FROM entries WHERE ref LIKE ? ORDER BY seq').all(like) as { ref: string; amount: string }[];
    return rows.map(({ ref, amount }) => `${ref} ${f(BigInt(amount))}`);
  } finally {
    db.close();
  }
};

describe('an owed hour counts as owed from the hour on', () => {
  // Catches: somebody who trades with, or takes out, what they already owe, because its published rate isn't read yet.
  it('is in what the account is worth and in what may leave it, before it is paid and by the same amount after', async () => {
    const w = await owing('cross');
    const before = await summary(w);
    expect(await hoursOf(w)).toEqual([]);
    // Bought at the mark: 10,000 less the fee, and less 1 dollar, which is 0.01% of 10,000.
    const cash = a(await money(w, ann));
    expect(before.equity).toBe(cash - a('1'));
    await publish(w, '0.0001');
    expect(await hoursOf(w)).toEqual([[BTC, HOUR, '-1']]);
    expect(await money(w, ann)).toBe(f(cash - a('1')));
    const after = await summary(w);
    expect([after.equity, after.free, after.withdrawable]).toEqual([before.equity, before.free, before.withdrawable]);
  });

  // Catches: an hour that comes to less, or to nothing, for who closes and takes the money out before the rate is read.
  it('comes to the published rate for who closed all and took out all meanwhile, and leaves nobody a debt', async () => {
    const w = await owing('cross');
    expect(await send(w, ann, closes('0.1', '99000'))).toMatchObject({ accepted: true });
    const all = (await summary(w)).withdrawable!;
    const cash = a(await money(w, ann));
    expect(all, 'the dollar that is owed stays').toBe(cash - a('1'));
    expect(await send(w, ann, takesOut(f(all + a('0.000001'))))).toMatchObject({ accepted: false });
    expect(await send(w, ann, takesOut(f(all)))).toMatchObject({ accepted: true });
    expect(await money(w, ann)).toBe('1');
    // The exchange publishes a little more than it expected.
    await publish(w, '0.0001003');
    expect(await hoursOf(w)).toEqual([[BTC, HOUR, '-1.003']]);
    expect(await money(w, ann)).toBe('0');
    expect(await entriesOf(w, '%funding:%')).toEqual([`funding:${BTC}:${HOUR} -1.003`, `covered:after:funding:${BTC}:${HOUR} 0.003`]);
  });

  // Catches: a part of an isolated position that is closed meanwhile, and an hour that then empties what is left of its margin.
  it('is shared by the part that was closed and the part that stays, as the margin is', async () => {
    const w = await owing('isolated', 40);
    const margin = (await positionOf(w, ann))!.margin;
    expect(await send(w, ann, closes('0.09', '99000'))).toMatchObject({ accepted: true });
    const cash = a(await money(w, ann));
    await publish(w, '0.0125');
    // 125 dollars, and one tenth of the position is still there: a tenth of its margin paid them, and the rest came from what was closed.
    expect(await hoursOf(w)).toEqual([[BTC, HOUR, '-125']]);
    expect(await money(w, ann)).toBe(f(cash - a('125')));
    expect(margin).toBeGreaterThan(a('240'));
    const left = (await positionOf(w, ann))!.margin;
    expect(left).toBeGreaterThan(a('10'));
    expect(left).toBeLessThan(a('13'));
  });

  // Catches: an hour taken from the rest of the account although the position it belongs to had lost all of its own money.
  it('takes nothing more from who lost the whole position meanwhile, and says so in the entries', async () => {
    const w = await owing('isolated');
    const outside = a('9500');
    w.now += 1;
    live(w, '90000', '0.0001');
    expect(await positionOf(w, ann)).toBeNull();
    expect(await money(w, ann), 'its own margin was a twentieth, and that is gone').toBe(f(outside));
    await publish(w, '0.0001');
    expect(await money(w, ann)).toBe(f(outside));
    expect(await entriesOf(w, '%funding:%')).toEqual([`funding:${BTC}:${HOUR} -1`, `covered:funding:${BTC}:${HOUR} 1`]);
  });

  it('is paid once over a restart, also when nothing that was in memory is left', async () => {
    const w = await owing('isolated');
    expect(await send(w, ann, closes('0.04', '99000'))).toMatchObject({ accepted: true });
    const cash = a(await money(w, ann));
    w.restart();
    live(w, '100000', '0.0002');
    await publish(w, '0.0001');
    w.restart();
    live(w, '100000', '0.0002');
    await w.venue.settleFunding();
    expect(await hoursOf(w)).toEqual([[BTC, HOUR, '-1']]);
    expect(await money(w, ann)).toBe(f(cash - a('1')));
  });

  // Catches: the version of the show failing to start, or paying another amount, on the accounts the version before it left with an owed hour.
  it('pays an hour that the version before wrote down without its terms', async () => {
    for (const mode of ['cross', 'isolated'] as const) {
      const w = await owing(mode);
      const cash = a(await money(w, ann));
      w.restart(() => {
        const db = new DatabaseSync(w.path);
        const { state } = db.prepare('SELECT state FROM accounts').get() as { state: string };
        const kept = JSON.parse(state);
        delete kept.sinceOwed;
        kept.owed = kept.owed.map(({ symbol, hour, size, price }: Record<string, unknown>) => ({ symbol, hour, size, price }));
        db.prepare('UPDATE accounts SET state = ?').run(JSON.stringify(kept));
        db.close();
      });
      live(w, '100000');
      await publish(w, '0.0001');
      expect(await hoursOf(w), mode).toEqual([[BTC, HOUR, '-1']]);
      expect(await money(w, ann), mode).toBe(f(cash - a('1')));
    }
  });
});

/** The same exchange, where many rates come in one read. */
function many(ratesOfAll: NonNullable<RealHistory['ratesOfMany']>) {
  const time = { now: HOUR - 60_000 };
  const store = new PracticeStore(':memory:');
  const alone = vi.fn(async ({ startMs }: { coin: string; startMs: number }) => [
    { timeMs: startMs + 1_020, rate: '0.0002', premium: null },
  ]);
  const warnings: string[] = [];
  const atOnce = vi.fn(ratesOfAll);
  const venue = new PracticeVenue({
    id: 'practice',
    displayName: 'Practice',
    appEnv: 'test',
    chainId: 421_614,
    deposit: null,
    clock: () => new Date(time.now),
    store,
    markets: COINS,
    start: a('10000'),
    addresses: null,
    warn: (message) => warnings.push(message),
    history: {
      candles: async () => [],
      candlesSoFar: async ({ endMs }) => ({ rows: [], wholeToMs: endMs }),
      fundingHistory: alone,
      ratesOfMany: atOnce,
      wideBook: async () => {
        throw new Error('no answer');
      },
    },
  });
  const w = { venue, close: () => store.close() } as unknown as World;
  open.push(w);
  const show = () => {
    for (const [coin, price] of [
      ['BTC', '100000'],
      ['HYPE', '60'],
      ['xyz:TSLA', '400'],
    ] as const) {
      venue.onBook({ coin, timeMs: time.now, bids: [{ px: price, sz: '100' }], asks: [{ px: price, sz: '100' }] });
      const nothing = { dayOpen: null, funding: null, openInterest: null, dayBaseVolume: null, dayVolume: null };
      venue.onPrices({ coin, mark: price, oracle: price, ...nothing });
    }
  };
  return { w, venue, time, alone, atOnce, warnings, show };
}
const table = (rate: Amount, ...coins: string[]): RatesByMarket => new Map(coins.map((coin) => [coin, new Map([[HOUR, rate]])]));

describe('nearly all rates come in one read', () => {
  async function holding(ratesOfAll: NonNullable<RealHistory['ratesOfMany']>) {
    const all = many(ratesOfAll);
    all.show();
    const buys = { price: '101000' };
    expect(await send(all.w, ann, market('buy', { amount: '0.01', ...buys }))).toMatchObject({ accepted: true });
    expect(await send(all.w, ann, market('buy', { amount: '20', price: '61', symbol: 'HYPE-PERP' }))).toMatchObject({ accepted: true });
    expect(await send(all.w, ann, market('buy', { amount: '3', price: '404', symbol: 'xyz:TSLA-PERP' }))).toMatchObject({ accepted: true });
    all.time.now = HOUR;
    all.show();
    all.venue.tick();
    await all.venue.settleFunding();
    return all;
  }

  // Catches: 180 reads before anybody's chart at a full hour (seen on the beta, 26 Dec 2026).
  it('so only a market that is not in it is read by itself, behind everybody who waits', async () => {
    const { w, venue, alone, atOnce, time } = await holding(async () => table(a('0.0001'), 'BTC', 'HYPE'));
    expect(await hoursOf(w)).toEqual([
      [BTC, HOUR, '-0.1'],
      ['HYPE-PERP', HOUR, '-0.12'],
      ['xyz:TSLA-PERP', HOUR, '-0.24'],
    ]);
    expect(alone.mock.calls.map(([asked]) => asked)).toEqual([{ coin: 'xyz:TSLA', startMs: HOUR - 1_000, turn: 'owed' }]);
    expect(atOnce).toHaveBeenCalledTimes(1);
    time.now += 60_000;
    venue.tick();
    await venue.settleFunding();
    expect(atOnce).toHaveBeenCalledTimes(1);
  });

  // Catches: a read just before the exchange has written the hour down, taken for a market list without rates, so that every market is read alone.
  it('waits for the hour to be published, and reads each market alone when it never comes', async () => {
    const { w, venue, alone, atOnce, time, show } = await holding(async () => new Map());
    expect([atOnce.mock.calls.length, alone.mock.calls.length]).toEqual([1, 0]);
    time.now = HOUR + 121_000;
    show();
    venue.tick();
    await venue.settleFunding();
    expect(alone.mock.calls.map(([{ coin }]) => coin).sort()).toEqual(['BTC', 'HYPE', 'xyz:TSLA']);
    expect((await hoursOf(w)).map(([, , amount]) => amount)).toEqual(['-0.2', '-0.24', '-0.24']);
  });

  it('one market that cannot be read holds no other back', async () => {
    const { w, alone, atOnce, warnings, venue, time } = await holding(async () => {
      throw new Error('TEST the exchange said no');
    });
    expect(atOnce).toHaveBeenCalledTimes(1);
    expect(alone).not.toHaveBeenCalled();
    alone.mockImplementationOnce(async () => {
      throw new Error('TEST this one never answers');
    });
    time.now = HOUR + 121_000;
    await venue.settleFunding();
    expect(await hoursOf(w)).toHaveLength(2);
    expect(warnings.join()).toContain('TEST this one never answers');
  });

  // Catches: a day that the exchange has summed up into one line, taken for the rate of an hour.
  it('takes the rate of single hours only, each at the hour it belongs to', async () => {
    const line = (coin: string, atMs: number, rate: string, samples?: number): RealFunding => ({
      coin,
      size: a('1'),
      rate: a(rate),
      amount: ZERO,
      atMs,
      ...(samples ? { samples } : {}),
    });
    const lines = [
      line('BTC', HOUR + 36, '0.0000056493'),
      line('ETH', HOUR + 36, '-0.00002', 24),
      line('BTC', HOUR + 3_600_109, '0.00001'),
    ];
    const funding = vi.fn(async () => lines);
    const rates = await ratesOfMany({ funding }, { startMs: HOUR - 1_000, nowMs: HOUR + 3_700_000 });
    expect(rates).toEqual(
      new Map([
        [
          'BTC',
          new Map([
            [HOUR, a('0.0000056493')],
            [HOUR + 3_600_000, a('0.00001')],
          ]),
        ],
      ]),
    );
    expect(funding).toHaveBeenCalledWith(
      expect.stringMatching(/^0x[0-9a-f]{40}$/),
      { fromMs: HOUR - 1_000, untilMs: HOUR + 3_700_000 },
      'first',
    );
    expect(await ratesOfMany({ funding: async () => null }, { startMs: 0, nowMs: 1 })).toBeNull();
  });
});
