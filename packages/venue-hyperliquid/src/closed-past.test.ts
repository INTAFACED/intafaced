import { add, ZERO } from '@intafaced/ledger-client/money';
import { encodeVenueWire, type UserVenueAccount } from '@intafaced/venue-contracts';
import { describe, expect, it } from 'vitest';
import { BOX_WEIGHT_BUDGET } from './budget.js';
import { FILLS_LISTED, FILLS_PAGE_CAP, FUNDING_PAGE_CAP, HL_TESTNET_VENUE_ID, int, obj, type Json } from './core.js';
import { HyperliquidTestnetUserVenue } from './venue.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.parse('2026-12-01T12:00:00.000Z');
const BEGINNING = new Date(0);
const accountOf = (owner: string): UserVenueAccount => ({ venueId: HL_TESTNET_VENUE_ID, owner, subAccount: null });
const ada = accountOf('0x00000000000000000000000000000000000000aa');
const ben = accountOf('0x00000000000000000000000000000000000000bb');

interface Row {
  readonly time: number;
  readonly [key: string]: Json;
}
const COINS = ['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE', 'LINK', 'AAVE'];
const fill = (n: number, time: number): Row => ({
  coin: COINS[n % COINS.length] ?? 'BTC',
  px: `${2000 + (n % 977)}.${n % 10}`,
  sz: `0.0${(n % 9) + 1}`,
  side: n % 2 ? 'A' : 'B',
  time,
  startPosition: '1.5',
  dir: n % 2 ? 'Close Long' : 'Open Long',
  closedPnl: n % 2 ? `${n % 5 ? '-' : ''}0.${String(n).padStart(6, '0')}1` : '0.0',
  hash: '0x0',
  oid: n,
  crossed: n % 3 === 0,
  fee: `0.00${(n % 89) + 1}`,
  tid: 1_000_000 + n,
  feeToken: 'USDC',
});
/** Trades that share a millisecond lie on every page's edge. */
const fillsUpTo = (count: number, lastMs: number, everyMs: number) =>
  Array.from({ length: count }, (_, i) => fill(i, lastMs - Math.floor((count - 1 - i) / 3) * everyMs));

/** Every coin is paid each hour. Once a day is 11 and a half days old, the exchange lists it as one row. */
function fundingAt(now: number): Row[] {
  const rows: Row[] = [];
  for (let day = Date.parse('2026-08-20T00:00:00.000Z'); day <= now; day += DAY) {
    const paid = COINS.flatMap((coin, c) =>
      Array.from({ length: 24 }, (_, h) => ({ coin, time: day + h * HOUR, units: ((h * 7 + c) % 13) - 4 })).filter(
        ({ time }) => time <= now,
      ),
    );
    const row = (time: number, coin: string, units: number, nSamples: number | null): Row => ({
      time,
      hash: '0x0',
      delta: {
        type: 'funding',
        coin,
        usdc: `${units < 0 ? '-' : ''}0.${String(Math.abs(units)).padStart(4, '0')}`,
        szi: '1.5',
        fundingRate: '0.00001',
        nSamples,
      },
    });
    if (day + DAY < now - 11.5 * DAY)
      for (const coin of COINS)
        rows.push(
          row(
            day,
            coin,
            paid.filter((one) => one.coin === coin).reduce((sum, { units }) => sum + units, 0),
            24,
          ),
        );
    else rows.push(...paid.sort((a, b) => a.time - b.time).map(({ time, coin, units }) => row(time, coin, units, null)));
  }
  return rows;
}

const timeOf = (row: Json) => int(obj(row, 'row').time, 'time');

/** The exchange as it answers: oldest first, at most a page, and only the newest `listed` of all. */
function exchange(of: (user: string, now: number) => { fills?: readonly Row[]; funding?: readonly Row[] }, listed = FILLS_LISTED) {
  let now = START;
  const asked: { readonly type: string; readonly rows: number }[] = [];
  const answers: Record<string, (body: { user?: string }) => Json> = {
    meta: () => ({ universe: COINS.map((name) => ({ name, szDecimals: 4, maxLeverage: 25 })) }),
    spotMeta: () => ({ tokens: [{ name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0 }], universe: [] }),
    userTwapSliceFillsByTime: () => [],
    userFillsByTime: ({ user = '' }) => (of(user, now).fills ?? []).slice(-listed),
    userFunding: ({ user = '' }) => [...(of(user, now).funding ?? [])],
  };
  const fetch = async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { type: string; user?: string; startTime?: number; endTime?: number };
    const all = answers[body.type]?.(body) ?? null;
    const cap = body.type === 'userFunding' ? FUNDING_PAGE_CAP : FILLS_PAGE_CAP;
    const answer =
      Array.isArray(all) && body.startTime !== undefined
        ? all.filter((row) => timeOf(row) >= (body.startTime ?? 0) && timeOf(row) <= (body.endTime ?? Infinity)).slice(0, cap)
        : all;
    asked.push({ type: body.type, rows: Array.isArray(answer) ? answer.length : 0 });
    return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
  };
  const venue = (extra: { shareReads?: boolean; budget?: typeof BOX_WEIGHT_BUDGET } = {}) =>
    new HyperliquidTestnetUserVenue({
      appEnv: 'test',
      fetch,
      clock: () => new Date(now),
      timeoutMs: 5_000,
      lane: () => 'person',
      ...extra,
    });
  return {
    venue,
    later: (ms: number) => (now += ms),
    /** The questions of this kind since the last look, each with the rows it was answered. */
    asked: (type: string) => {
      const rows = asked.filter((one) => one.type === type).map((one) => one.rows);
      asked.length = 0;
      return rows;
    },
  };
}

/** Every field of every row, as text: comparing thousands of objects one by one takes seconds. */
const same = (a: unknown, b: unknown) => JSON.stringify(encodeVenueWire(a)) === JSON.stringify(encodeVenueWire(b));

describe('a past that is over is read once', () => {
  it('trades: the same list and totals to the last digit as reading all of it, with two questions instead of one a page', async () => {
    const all = fillsUpTo(5_000, START - 2 * DAY, 7 * MINUTE);
    const x = exchange(() => ({ fills: all }));
    const [each, once] = [x.venue(), x.venue({ shareReads: true })];
    await once.fills(ada, BEGINNING);
    for (const minutes of [1, 26 * 60]) {
      const now = x.later(minutes * MINUTE);
      all.push(...Array.from({ length: 40 }, (_, i) => fill(all.length + i, now - (40 - (i >> 1)) * 1_000)));
      x.asked('');
      const whole = (await each.fills(ada, BEGINNING)).value;
      expect(x.asked('userFillsByTime')).toHaveLength(3);
      const got = (await once.fills(ada, BEGINNING)).value;
      const [begins = 0, , ...more] = x.asked('userFillsByTime');
      expect([begins <= 3, more]).toEqual([true, []]);
      expect([whole.length, same(got, whole)]).toEqual([all.length, true]);
      const totals = (list: typeof got) => [
        list.reduce((sum, { realisedPnl }) => add(sum, realisedPnl ?? ZERO), ZERO),
        list.reduce((sum, { venueFee }) => add(sum, venueFee), ZERO),
      ];
      expect(totals(got)).toEqual(totals(whole));
    }
    expect((await once.fills(ada, BEGINNING, false, { fresh: true })).value).toHaveLength(5_080);
    expect(x.asked('userFillsByTime')).toHaveLength(3);
  });

  // Catches: beside other people somebody with more than 6,000 trades never sees them, because every try begins at the first page and spends their
  // share of a minute on it again.
  it('trades: a past longer than one minute allows goes on where the last try stopped', async () => {
    const all = fillsUpTo(9_000, START - 2 * DAY, MINUTE);
    const x = exchange((user) => ({ fills: user === ada.owner ? all : [] }));
    const once = x.venue({ budget: { ...BOX_WEIGHT_BUDGET, waitMs: 0 }, shareReads: true });
    const others = () => Promise.all(['b1', 'b2', 'b3'].map((end) => once.fills(accountOf(ada.owner.replace(/aa$/, end)), BEGINNING)));
    await others();
    await expect(once.fills(ada, BEGINNING)).rejects.toThrow("this account's share");
    x.later(61_000);
    await others();
    expect(same((await once.fills(ada, BEGINNING)).value, (await x.venue().fills(ada, BEGINNING)).value)).toBe(true);
  });

  it('trades: what the exchange no longer lists, or lists differently, is not given either', async () => {
    let all = fillsUpTo(4_600, START - 2 * DAY, MINUTE);
    const x = exchange(() => ({ fills: all }), 4_600);
    const [each, once] = [x.venue(), x.venue({ shareReads: true })];
    const agree = async () => {
      const now = x.later(MINUTE);
      const got = (await once.fills(ada, BEGINNING)).value;
      expect(same(got, (await each.fills(ada, BEGINNING)).value)).toBe(true);
      return now;
    };
    const now = await agree();
    all = [...all, ...Array.from({ length: 9 }, (_, i) => fill(7_000 + i, now + i))];
    await agree();
    all = all.map((row, i) => (i === 9 ? { ...row, fee: '0.5' } : row));
    await agree();
    const edge = Math.max(...all.filter(({ time }) => time <= now - DAY).map(({ time }) => time));
    all = all.filter(({ time }) => time !== edge);
    await agree();
  });

  it('trades: more than the exchange lists are read whole each time, and nobody is given the past of somebody else', async () => {
    const mine = fillsUpTo(FILLS_LISTED + 50, START - 2 * DAY, MINUTE);
    const theirs = fillsUpTo(2_500, START - 3 * DAY, 5 * MINUTE);
    const x = exchange((user) => ({ fills: user === ada.owner ? mine : theirs }));
    const [each, once] = [x.venue(), x.venue({ shareReads: true })];
    for (let round = 0; round < 2; round += 1) {
      const got = await Promise.all([ada, ben].map(async (who) => (await once.fills(who, BEGINNING)).value));
      const whole = await Promise.all([ada, ben].map(async (who) => (await each.fills(who, BEGINNING)).value));
      expect([got.map((list) => list.length), same(got, whole)]).toEqual([[FILLS_LISTED, 2_500], true]);
      x.later(MINUTE);
    }
  });

  it('funding: the same payments on each of 20 days, while the hours of older days are joined into one row', async () => {
    let now = START;
    const x = exchange(() => ({ funding: fundingAt(now) }));
    const [each, once] = [x.venue(), x.venue({ shareReads: true })];
    let saved = 0;
    for (let day = 0; day < 20; day += 1) {
      now = x.later(DAY + 7 * MINUTE);
      x.asked('');
      const whole = (await each.fundingPayments(ada, BEGINNING)).value;
      saved += x.asked('userFunding').length;
      expect(same((await once.fundingPayments(ada, BEGINNING)).value, whole)).toBe(true);
      saved -= x.asked('userFunding').length;
    }
    expect(saved).toBeGreaterThan(60);
  });
});
