import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RealFunding } from '@intafaced/address-reader';
import { ZERO, type Amount } from '@intafaced/ledger-client/money';
import { withdrawalAssetOf, type VenueIntent } from '@intafaced/venue-contracts';
import type { RealHistory } from './engine.js';
import { a, BTC, f, market, money, person, positionOf, send, world, type Person, type World } from './practice.testkit.js';
import { ratesOfMany, type RatesByMarket } from './rates.js';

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

/** The account as the version before wrote it down: an owed hour without its terms. */
function forgetsTerms(w: World): void {
  const db = new DatabaseSync(w.path);
  const { state } = db.prepare('SELECT state FROM accounts').get() as { state: string };
  const kept = JSON.parse(state);
  delete kept.sinceOwed;
  kept.owed = kept.owed.map(({ symbol, hour, size, price }: Record<string, unknown>) => ({ symbol, hour, size, price }));
  db.prepare('UPDATE accounts SET state = ?').run(JSON.stringify(kept));
  db.close();
}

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

  // Catches: money taken out that the exchange only expected to pay, and that nobody ever paid when the published rate came to less.
  it('brings nothing that can leave before it is paid', async () => {
    const w = world();
    open.push(w);
    live(w, '100000', '0.0001');
    expect(await send(w, ann, market('sell', { amount: '0.1', price: '99000' }))).toMatchObject({ accepted: true });
    w.now = HOUR - 60;
    live(w, '100000', '0.0001');
    w.now = HOUR;
    w.venue.tick();
    expect(await send(w, ann, market('buy', { amount: '0.1', price: '101000', reduceOnly: true }))).toMatchObject({ accepted: true });
    const cash = a(await money(w, ann));
    const now = await summary(w);
    expect([now.equity, now.withdrawable], 'the dollar it expects is worth something, and can’t leave').toEqual([cash + a('1'), cash]);
    expect(await send(w, ann, takesOut(f(cash + a('0.000001'))))).toMatchObject({ accepted: false });
    expect(await send(w, ann, takesOut(f(cash)))).toMatchObject({ accepted: true });
    await publish(w, '0.00008');
    expect(await money(w, ann)).toBe('0.8');
    expect(await entriesOf(w, '%:funding:%')).toEqual([]);
  });

  it('brings an isolated position no margin that can be taken out before it is paid', async () => {
    const w = await owing('isolated', 10);
    const removable = async () => (await w.venue.isolatedMargin(ann.account, BTC)).value.removable;
    const takes = async (amount: string) =>
      send(w, ann, {
        kind: 'update_isolated_margin',
        symbol: BTC,
        direction: 'remove',
        amount: a(amount),
        changeKey: `owed:margin:${amount}`,
      });
    live(w, '101000', '0.0001');
    const costs = await removable();
    await publish(w, '-0.0001');
    // It was to cost a dollar and brought one.
    expect(await removable()).toBe(costs + a('2'));
    w.now = HOUR + 3_600_000 - 60;
    live(w, '101000', '-0.0001');
    const before = await removable();
    w.now = HOUR + 3_600_000;
    w.venue.tick();
    expect(await removable(), 'what the next hour may bring').toBe(before);
    expect(await takes(f(before + a('0.5')))).toMatchObject({ accepted: false });
  });

  // Catches: dollars below zero that nobody covers as long as an isolated position is open elsewhere, and that a later deposit then pays.
  it('leaves nobody a debt either who still has an isolated position in another market', async () => {
    const w = world();
    open.push(w);
    const both = () => {
      live(w, '100000', '0.0001');
      live(w, '60', '0.0001', 'HYPE');
    };
    both();
    expect(await send(w, ann, isolated('HYPE-PERP', 5))).toMatchObject({ accepted: true });
    expect(await send(w, ann, market('buy', { amount: '20', price: '61', symbol: 'HYPE-PERP' }))).toMatchObject({ accepted: true });
    expect(await send(w, ann, market('buy', { amount: '0.1', price: '101000' }))).toMatchObject({ accepted: true });
    w.now = HOUR - 60;
    both();
    w.now = HOUR;
    w.venue.tick();
    expect(await send(w, ann, closes('0.1', '99000'))).toMatchObject({ accepted: true });
    expect(await send(w, ann, takesOut(f((await summary(w)).withdrawable!)))).toMatchObject({ accepted: true });
    await publish(w, '0.0001003');
    expect(await hoursOf(w)).toEqual([
      [BTC, HOUR, '-1.003'],
      ['HYPE-PERP', HOUR, '-0.12036'],
    ]);
    expect(await entriesOf(w, 'covered:after:%')).toEqual([`covered:after:funding:${BTC}:${HOUR} 0.003`]);
    expect(await money(w, ann), 'the margin of the open position is all there is').toBe(f((await positionOf(w, ann, 'HYPE-PERP'))!.margin));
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

  // Catches: an hour charged at the oracle price of a list, which is up to 20 seconds old, because the market was asked for only a moment before the hour
  // and its own prices were not there yet; and money that leaves, or a position that is closed, by such a price meanwhile.
  it.each([
    ['cross', 'open'],
    ['isolated', 'open'],
    ['cross', 'closed'],
  ] as const)('is charged once at the price of its own moment, also on a position opened just before it (%s, %s)', async (mode, then) => {
    const w = world();
    open.push(w);
    const says = (oracle: string, listed: boolean) =>
      w.venue.onPrices({
        coin: 'BTC',
        mark: '400',
        oracle,
        funding: listed ? '0.5' : '0.0001',
        listed,
        dayOpen: null,
        openInterest: null,
        dayBaseVolume: null,
        dayVolume: null,
      });
    w.now = HOUR - 40;
    w.book('BTC', { bid: '400', ask: '400' });
    says('398', true);
    if (mode === 'isolated') await send(w, ann, isolated(BTC, 40));
    expect(await send(w, ann, market('buy', { amount: '1', price: '404' }))).toMatchObject({ accepted: true });
    const cash = a(await money(w, ann));
    w.now = HOUR + 1;
    w.venue.tick();
    if (then === 'closed') expect(await send(w, ann, closes('1', '396'))).toMatchObject({ accepted: true });
    const left = then === 'closed' ? a(await money(w, ann)) : cash;
    w.opens.push({ openMs: HOUR, open: '397', high: '397', low: '397', close: '397', volume: '1' });
    await publish(w, '0.0001');
    expect(await hoursOf(w)).toEqual([]);
    expect(await positionOf(w, ann)).toEqual(then === 'closed' ? null : expect.anything());
    expect(await send(w, ann, takesOut('50'))).toMatchObject({ accepted: false, refusal: { code: 'feed_stale' } });
    w.now += 200;
    says('400', false);
    const worth = (await summary(w)).equity;
    await w.venue.settleFunding();
    says('401', false);
    await w.venue.settleFunding();
    expect(await hoursOf(w)).toEqual([[BTC, HOUR, '-0.04']]);
    expect(await money(w, ann)).toBe(f(left - a('0.04')));
    expect((await summary(w)).equity).toBe(worth);
  });

  // Catches: an hour that is never paid, and an account that stays locked, because the market's own price doesn't come; and one charged at a price from
  // after it, because the market was away as it struck.
  it.each([
    ['never comes', 5_001],
    ['was away as it struck', 1_000],
  ])('is charged at the price it began with when the market’s own %s', async (what, later) => {
    const w = world();
    open.push(w);
    w.now = HOUR - 40;
    w.book('BTC', { bid: '400', ask: '400' });
    const says = (oracle: string, listed: boolean) =>
      w.venue.onPrices({
        coin: 'BTC',
        mark: '400',
        oracle,
        funding: '0.0001',
        listed,
        dayOpen: null,
        openInterest: null,
        dayBaseVolume: null,
        dayVolume: null,
      });
    says('398', true);
    expect(await send(w, ann, market('buy', { amount: '1', price: '404' }))).toMatchObject({ accepted: true });
    if (later < 5_000) w.venue.onAway(['BTC'], 'the line dropped');
    w.now = HOUR + 1;
    w.venue.tick();
    w.opens.push({ openMs: HOUR, open: '399', high: '399', low: '399', close: '399', volume: '1' });
    w.now = HOUR + later;
    if (later < 5_000) w.book('BTC', { bid: '400', ask: '400' });
    says(later < 5_000 ? '405' : '398', later > 5_000);
    expect(await send(w, ann, takesOut('50')), what).toMatchObject({ accepted: true });
    await publish(w, '0.0001');
    expect(await hoursOf(w)).toEqual([[BTC, HOUR, '-0.0399']]);
  });

  // Catches: everything taken out in the first seconds after a restart, before anybody can say what the owed hour costs.
  it('lets nothing leave after a restart before the market has a price again, and locks nobody out when it never gets one', async () => {
    const w = await owing('cross');
    expect(await send(w, ann, closes('0.1', '99000'))).toMatchObject({ accepted: true });
    w.restart(() => forgetsTerms(w));
    w.now += 1_000;
    expect(await send(w, ann, takesOut('50'))).toMatchObject({ accepted: false, refusal: { code: 'feed_stale' } });
    w.now += 61_000;
    expect(await send(w, ann, takesOut('51'))).toMatchObject({ accepted: true });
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
      w.restart(() => forgetsTerms(w));
      live(w, '100000');
      await publish(w, '0.0001');
      expect(await hoursOf(w), mode).toEqual([[BTC, HOUR, '-1']]);
      expect(await money(w, ann), mode).toBe(f(cash - a('1')));
    }
  });

  // Catches: the worth of the whole position of that hour set against the cost of the part that is still open.
  it('takes no more than a part has that was closed before the version changed', async () => {
    const w = await owing('isolated', 40);
    expect(await send(w, ann, closes('0.09', '99000'))).toMatchObject({ accepted: true });
    w.restart(() => forgetsTerms(w));
    live(w, '100000');
    const { margin } = (await positionOf(w, ann))!;
    const cash = a(await money(w, ann)) - margin;
    await publish(w, '0.0125');
    expect(await hoursOf(w)).toEqual([[BTC, HOUR, f(-margin)]]);
    expect(await money(w, ann)).toBe(f(cash));
  });
});

/** The same exchange, where many rates come in one read. */
function many(ratesOfAll: NonNullable<RealHistory['ratesOfMany']>) {
  const alone = vi.fn(async ({ startMs }: { coin: string; startMs: number }) => [
    { timeMs: startMs + 1_020, rate: '0.0002', premium: null },
  ]);
  const atOnce = vi.fn(ratesOfAll);
  const w = world({ history: { fundingHistory: alone, ratesOfMany: atOnce } });
  open.push(w);
  const show = () => {
    live(w, '100000');
    live(w, '60', null, 'HYPE');
    live(w, '400', null, 'xyz:TSLA');
  };
  return { w, alone, atOnce, show };
}
const table = (rate: Amount, ...coins: string[]): RatesByMarket => new Map(coins.map((coin) => [coin, new Map([[HOUR, rate]])]));

describe('nearly all rates come in one read', () => {
  async function holding(ratesOfAll: NonNullable<RealHistory['ratesOfMany']>) {
    const all = many(ratesOfAll);
    all.show();
    expect(await send(all.w, ann, market('buy', { amount: '0.01', price: '101000' }))).toMatchObject({ accepted: true });
    expect(await send(all.w, ann, market('buy', { amount: '20', price: '61', symbol: 'HYPE-PERP' }))).toMatchObject({ accepted: true });
    expect(await send(all.w, ann, market('buy', { amount: '3', price: '404', symbol: 'xyz:TSLA-PERP' }))).toMatchObject({ accepted: true });
    all.w.now = HOUR;
    all.show();
    all.w.venue.tick();
    await all.w.venue.settleFunding();
    return all;
  }

  // Catches: 180 reads before anybody's chart at a full hour (seen on the beta, 26 Dec 2026).
  it('so only a market that is not in it is read by itself, behind everybody who waits', async () => {
    const { w, alone, atOnce } = await holding(async () => table(a('0.0001'), 'BTC', 'HYPE'));
    expect(await hoursOf(w)).toEqual([
      [BTC, HOUR, '-0.1'],
      ['HYPE-PERP', HOUR, '-0.12'],
      ['xyz:TSLA-PERP', HOUR, '-0.24'],
    ]);
    expect(alone.mock.calls.map(([asked]) => asked)).toEqual([{ coin: 'xyz:TSLA', startMs: HOUR - 1_000, turn: 'owed' }]);
    expect(atOnce).toHaveBeenCalledTimes(1);
    w.now += 60_000;
    w.venue.tick();
    await w.venue.settleFunding();
    expect(atOnce).toHaveBeenCalledTimes(1);
  });

  // Catches: a read just before the exchange has written the hour down, taken for a market list without rates, so that every market is read alone.
  it('waits for the hour to be published, and reads each market alone when it never comes', async () => {
    const { w, alone, atOnce, show } = await holding(async () => new Map());
    expect([atOnce.mock.calls.length, alone.mock.calls.length]).toEqual([1, 0]);
    w.now = HOUR + 121_000;
    show();
    w.venue.tick();
    await w.venue.settleFunding();
    expect(alone.mock.calls.map(([{ coin }]) => coin).sort()).toEqual(['BTC', 'HYPE', 'xyz:TSLA']);
    expect((await hoursOf(w)).map(([, , amount]) => amount)).toEqual(['-0.2', '-0.24', '-0.24']);
  });

  // Catches: a debt that is covered while another hour is still owed, so that money is made of nothing when that one costs less than expected.
  it.each([
    { hype: '0.0001', left: '0.4', covered: [] },
    { hype: '0.001', left: '0', covered: [`covered:after:funding:HYPE-PERP:${HOUR} 5`] },
  ])('covers a debt only once no hour is owed any more: $hype', async ({ hype, left, covered }) => {
    let published = false;
    const history = {
      ratesOfMany: async () => (published ? table(a('0.0015'), 'BTC') : new Map()),
      fundingHistory: async () => [{ timeMs: HOUR + 36, rate: hype, premium: null }],
    };
    const w: World = world({ history });
    open.push(w);
    const both = () => {
      live(w, '100000', '0.001');
      live(w, '60', '0.001', 'HYPE');
    };
    both();
    const HYPE = { symbol: 'HYPE-PERP', amount: '100' };
    expect(await send(w, ann, market('buy', { amount: '0.1', price: '101000' }))).toMatchObject({ accepted: true });
    expect(await send(w, ann, market('buy', { ...HYPE, price: '61' }))).toMatchObject({ accepted: true });
    w.now = HOUR - 60;
    both();
    w.now = HOUR;
    w.venue.tick();
    expect(await send(w, ann, closes('0.1', '99000'))).toMatchObject({ accepted: true });
    expect(await send(w, ann, market('sell', { ...HYPE, price: '59', reduceOnly: true }))).toMatchObject({ accepted: true });
    expect(await send(w, ann, takesOut(f((await summary(w)).withdrawable!)))).toMatchObject({ accepted: true });
    expect(await money(w, ann), 'the 10 and the 6 dollars that are expected').toBe('16');
    published = true;
    await w.venue.settleFunding();
    await w.venue.settleFunding();
    expect((await hoursOf(w)).map(([, , amount]) => amount)).toEqual(['-15', hype === '0.001' ? '-6' : '-0.6']);
    expect(await money(w, ann)).toBe(left);
    expect(await entriesOf(w, 'covered:%')).toEqual(covered);
  });

  // Catches: an hour nobody saw strike, counted at the price of when we were back; and a later hour of the same position that is paid before it
  // from the one read and takes the margin that was the earlier one's.
  it('pays the hours of one isolated position in their order, each at its own price', async () => {
    const next = HOUR + 3_600_000;
    const history = {
      fundingHistory: vi.fn(async ({ startMs }: { startMs: number }) =>
        [HOUR, next].filter((at) => at >= startMs && at <= w.now).map((at) => ({ timeMs: at + 36, rate: '0.02', premium: null })),
      ),
      // Only the later hour is ever in it.
      ratesOfMany: vi.fn(async () => (w.now < next ? new Map() : new Map([['BTC', new Map([[next, a('0.02')]])]]))),
    };
    let away = true;
    const w: World = world({
      history: {
        fundingHistory: async (want) => {
          if (away) throw new Error('TEST the exchange said no');
          return history.fundingHistory(want);
        },
        ratesOfMany: history.ratesOfMany,
      },
    });
    open.push(w);
    live(w, '100000', '0.0001');
    await send(w, ann, isolated(BTC, 40));
    expect(await send(w, ann, market('buy', { amount: '0.1', price: '101000' }))).toMatchObject({ accepted: true });
    const { margin } = (await positionOf(w, ann))!;
    const cash = a(await money(w, ann)) - margin;
    // We are away as the first hour strikes, and back at a lower price.
    w.now = HOUR + 1_800_000;
    w.restart();
    live(w, '99000', '0.0001');
    w.venue.tick();
    await w.venue.settleFunding();
    expect(await hoursOf(w)).toEqual([]);
    w.now = next - 60;
    live(w, '100000', '0.0001');
    w.now = next;
    w.venue.tick();
    await w.venue.settleFunding();
    expect(await hoursOf(w), 'the second waits for the first').toEqual([]);
    away = false;
    for (const openMs of [HOUR, next]) w.opens.push({ openMs, open: '100000', high: '100000', low: '99000', close: '100000', volume: '1' });
    await w.venue.settleFunding();
    expect(await hoursOf(w)).toEqual([
      [BTC, HOUR, '-200'],
      [BTC, next, f(a('200') - margin)],
    ]);
    expect(await money(w, ann)).toBe(f(cash));
  });

  it('one market that cannot be read holds no other back', async () => {
    const { w, alone, atOnce } = await holding(async () => {
      throw new Error('TEST the exchange said no');
    });
    expect(atOnce).toHaveBeenCalledTimes(1);
    expect(alone).not.toHaveBeenCalled();
    alone.mockImplementationOnce(async () => {
      throw new Error('TEST this one never answers');
    });
    w.now = HOUR + 121_000;
    await w.venue.settleFunding();
    expect(await hoursOf(w)).toHaveLength(2);
    expect(w.warnings.join()).toContain('TEST this one never answers');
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
