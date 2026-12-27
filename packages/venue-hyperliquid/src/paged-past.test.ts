import { add, formatAmount, ZERO } from '@intafaced/ledger-client/money';
import { encodeVenueWire, type UserVenueAccount } from '@intafaced/venue-contracts';
import { describe, expect, it } from 'vitest';
import { FILLS_PAGE_CAP, FUNDING_PAGE_CAP, HL_TESTNET_VENUE_ID, int, obj, str, type Json } from './core.js';
import { PagedPast } from './paged-past.js';
import { HyperliquidTestnetUserVenue } from './venue.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.parse('2026-12-01T12:00:00.000Z');
const BEGINNING = new Date(0);
/** External: "only the 10000 most recent fills are available" (Hyperliquid's info endpoint, `userFillsByTime`, read 27 Dec 2026). */
const FILLS_LISTED = 10_000;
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
const byId = (a: Json, b: Json) => Number(obj(a, 'row').id) - Number(obj(b, 'row').id);

/** The exchange as it answers: oldest first, at most a page, and only the newest `listed` of all. */
function exchange(of: (user: string, now: number) => { fills?: readonly Row[]; funding?: readonly Row[] }, listed = FILLS_LISTED) {
  let now = START;
  const asked: { readonly type: string; readonly rows: number }[] = [];
  /** How many turns the answers took: questions that are out together share one. */
  let turns = 0;
  let turn: Promise<void> | null = null;
  const nextTurn = () =>
    (turn ??= new Promise<void>((done) => setImmediate(done)).then(() => {
      turns += 1;
      turn = null;
    }));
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
    await nextTurn();
    return { ok: true, status: 200, text: async () => JSON.stringify(answer) };
  };
  const venue = (extra: { shareReads?: boolean } = {}) =>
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
    /** What was asked of this kind since the last look, and in how many turns. */
    asked: (type: string) => {
      const seen = { questions: asked.filter((one) => one.type === type).length, turns };
      asked.length = turns = 0;
      return seen;
    },
  };
}

/** Every field of every row, as text: comparing thousands of objects one by one takes seconds. */
const same = (a: unknown, b: unknown) => JSON.stringify(encodeVenueWire(a)) === JSON.stringify(encodeVenueWire(b));

type Shown = Awaited<ReturnType<HyperliquidTestnetUserVenue['fills']>>['value'];
const totals = (list: Shown) => [
  list.length,
  formatAmount(list.reduce((sum, { realisedPnl }) => add(sum, realisedPnl ?? ZERO), ZERO)),
  formatAmount(list.reduce((sum, { venueFee }) => add(sum, venueFee), ZERO)),
];

// Catches: any past, however it was corrected since the last look, of which a row is left out or shown as it was.
it('whatever happened since the last look: every row as it is now, or the refusal of one page after another', async () => {
  let turn = 7;
  const upTo = (most: number) => (turn = (turn * 48_271) % 2_147_483_647) % most;
  const seen = { side: 0, refused: 0 };
  for (let past = 0; past < 400; past += 1) {
    let next = 0;
    let rows: Row[] = [];
    const add = (time: number) => rows.push({ id: String(next++), time, fee: '1' });
    for (let i = upTo(70); i > 0; i -= 1) add(1 + upTo(60));
    const kept = new PagedPast();
    for (let look = 0; look < 6; look += 1) {
      const now = rows.toSorted((a, b) => a.time - b.time);
      const question = () => {
        const asked: (number | undefined)[] = [];
        return {
          asked,
          key: 'one',
          from: 0,
          cap: 8,
          read: (row: Json) => ({ id: str(obj(row, 'row').id, 'id'), time: timeOf(row) }),
          tooMany: (ms: number) => new Error(`too many at ${ms}`),
          ask: async (from: number, to?: number) => {
            asked.push(to);
            return now.filter(({ time }) => time >= from && time <= (to ?? Infinity)).slice(0, 8);
          },
        };
      };
      const [q, slow] = [question(), question()];
      const [got, whole] = await Promise.allSettled([kept.read(q), new PagedPast().read(slow)]);
      const right = got.status === 'fulfilled' && same([...got.value].sort(byId), now.toSorted(byId));
      if (!right) expect(got).toEqual(whole);
      seen.side += q.asked.some((to) => to !== undefined) ? 1 : 0;
      seen.refused += whole.status === 'rejected' ? 1 : 0;
      for (let i = upTo(6); i > 0; i -= 1) add(upTo(3) ? 1 + upTo(60) : 60 + look);
      if (upTo(4) === 0) for (let i = 9, time = 1 + upTo(60); i > 0; i -= 1) add(time);
      rows = rows
        .filter(() => upTo(12) > 0)
        .map((row) => (upTo(12) ? row : { ...row, fee: `${upTo(9)}`, time: upTo(2) ? row.time : 1 + upTo(60) }));
    }
  }
  expect(seen.side).toBeGreaterThan(500);
  expect(seen.refused).toBeGreaterThan(100);
});

describe('a long past comes in the time of one page, and is what the exchange lists now', () => {
  it('trades: the same list and totals to the last digit as one page after another', async () => {
    const all = fillsUpTo(7_000, START - 2 * DAY, 7 * MINUTE);
    const x = exchange(() => ({ fills: all }));
    const venue = x.venue({ shareReads: true });
    const paged = async () => {
      x.asked('');
      const { value } = await venue.fills(ada, BEGINNING);
      return { value, ...x.asked('userFillsByTime') };
    };
    const first = await paged();
    expect(first.turns).toBeGreaterThanOrEqual(4);
    for (const minutes of [1, 26 * 60]) {
      const now = x.later(minutes * MINUTE);
      all.push(...Array.from({ length: 40 }, (_, i) => fill(all.length + i, now - (40 - (i >> 1)) * 1_000)));
      const whole = (await x.venue().fills(ada, BEGINNING)).value;
      const got = await paged();
      expect([got.value.length, same(got.value, whole), totals(got.value)]).toEqual([all.length, true, totals(whole)]);
      expect([got.questions <= first.questions, got.turns <= first.turns - 3]).toEqual([true, true]);
    }
  });

  // Catches: a history kept from before, which leaves out what the exchange has corrected or added since in the middle of it.
  it.each<[string, (rows: Row[]) => Row[]]>([
    ['a corrected fee', (rows) => rows.map((row, i) => (i === 1_000 ? { ...row, fee: '0.51' } : row))],
    ['a late trade with the time of another', (rows) => rows.flatMap((row, i) => (i === 1_000 ? [row, fill(90_000, row.time)] : [row]))],
    ['a trade that was taken back', (rows) => rows.filter((_, i) => i !== 1_000)],
    ['more late trades than a page holds', (rows) => rows.flatMap((row, i) => (i < 2_500 ? [row, fill(90_000 + i, row.time)] : [row]))],
  ])('trades: %s in the middle, days later, is shown at once', async (_what, correct) => {
    let all = fillsUpTo(5_000, START - 5 * DAY, MINUTE);
    const x = exchange(() => ({ fills: all }));
    const venue = x.venue({ shareReads: true });
    const before = (await venue.fills(ada, BEGINNING)).value;
    x.later(DAY);
    all = correct(all);
    const got = (await venue.fills(ada, BEGINNING)).value;
    const whole = (await x.venue().fills(ada, BEGINNING)).value;
    expect([totals(got), same(got, whole), same(got, before)]).toEqual([totals(whole), true, false]);
    expect(whole).toHaveLength(all.length);
  });

  // Catches: 2 of 3,802 trades left out without a word, because a remembered page began at a trade that is gone and the next moment holds more
  // trades than a page.
  it('trades: more at one moment than a page holds is refused as one page after another refuses it, whatever was remembered', async () => {
    let all = fillsUpTo(3_000, START - 5 * DAY, MINUTE);
    const x = exchange(() => ({ fills: all }));
    const venue = x.venue({ shareReads: true });
    const edge = all[1_800]!.time;
    const crowded = (rows: number) => [
      ...all.filter(({ time }) => time < edge),
      ...Array.from({ length: rows }, (_, i) => fill(90_000 + i, edge + MINUTE)),
      fill(99_999, edge + 2 * MINUTE),
    ];
    const whole = all;
    for (const rows of [FILLS_PAGE_CAP, FILLS_PAGE_CAP + 1]) {
      all = whole;
      x.later(DAY);
      await venue.fills(ada, BEGINNING);
      x.later(DAY);
      all = crowded(rows);
      const [got, slow] = await Promise.allSettled([venue.fills(ada, BEGINNING), x.venue().fills(ada, BEGINNING)]);
      expect(got.status).toBe('rejected');
      expect(got).toEqual(slow);
    }
  });

  it('trades: more than the exchange lists, and nobody is given the past of somebody else', async () => {
    const mine = fillsUpTo(FILLS_LISTED + 50, START - 2 * DAY, MINUTE);
    const theirs = fillsUpTo(2_500, START - 3 * DAY, 5 * MINUTE);
    const x = exchange((user) => ({ fills: user === ada.owner ? mine : theirs }));
    const venue = x.venue({ shareReads: true });
    for (let round = 0; round < 2; round += 1) {
      const got = await Promise.all([ada, ben].map(async (who) => (await venue.fills(who, BEGINNING)).value));
      const whole = await Promise.all([ada, ben].map(async (who) => (await x.venue().fills(who, BEGINNING)).value));
      expect([got.map((list) => list.length), same(got, whole)]).toEqual([[FILLS_LISTED, 2_500], true]);
      mine.push(...Array.from({ length: 30 }, (_, i) => fill(50_000 + round * 100 + i, x.later(1_000))));
      x.later(MINUTE);
    }
  });

  it('funding: the same payments on each of 12 days, also when one is corrected and while the hours of older days are joined', async () => {
    let now = START;
    let fixed = '';
    const right = (row: Row, i: number): Row =>
      i === 700 && fixed !== '' ? { ...row, delta: { ...obj(row.delta ?? null, 'delta'), usdc: fixed } } : row;
    const x = exchange(() => ({ funding: fundingAt(now).map(right) }));
    const venue = x.venue({ shareReads: true });
    const turns = { side: 0, one: 0 };
    for (let look = 0; look < 24; look += 1) {
      // The first look of a day finds hours joined that a page began with, and reads one page after another. The second one is side by side.
      now = x.later(look % 2 ? MINUTE : DAY + 7 * MINUTE);
      if (look === 9) fixed = '0.99';
      x.asked('');
      const got = (await venue.fundingPayments(ada, BEGINNING)).value;
      if (look % 2) turns.side += x.asked('userFunding').turns;
      x.asked('');
      const whole = (await x.venue().fundingPayments(ada, BEGINNING)).value;
      if (look % 2) turns.one += x.asked('userFunding').turns;
      expect(same(got, whole)).toBe(true);
      expect(got.some(({ amount }) => formatAmount(amount) === '0.99')).toBe(fixed !== '');
    }
    expect(turns.side * 2).toBeLessThan(turns.one);
  });
});
