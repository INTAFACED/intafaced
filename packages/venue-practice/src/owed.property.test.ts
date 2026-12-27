import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it, vi } from 'vitest';
import { withdrawalAssetOf, type VenueIntent } from '@intafaced/venue-contracts';
import { thaw } from './codec.js';
import { a, BTC, exit, market, order, person, type Person, type World } from './practice.testkit.js';
import { profiled } from './profile.testkit.js';
import { randomRun, sendKnown as send } from './random-run.testkit.js';

vi.mock(import('./signing.js'), async (real) => (await import('./known-signatures.testkit.js')).withKnownSignatures(await real()));

/** The same run for the same seed, so that a failure can be played again. */
function dice(seed: number) {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, pick: <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]!, up: (to: number) => Math.floor(next() * to) };
}

const COINS = [
  { coin: 'BTC', symbol: BTC, from: 100_000, size: (n: number) => ((n + 1) / 100).toString() },
  { coin: 'HYPE', symbol: 'HYPE-PERP', from: 60, size: (n: number) => ((n + 1) * 5).toString() },
  { coin: 'xyz:TSLA', symbol: 'xyz:TSLA-PERP', from: 400, size: (n: number) => (n + 1).toString() },
];
const HOUR = 3_600_000;
/** Up to the most the exchange ever takes in an hour, so that a payment meets the end of a position's own money too. */
const RATES = ['0.0000125', '-0.0000207', '0.0003', '-0.0011', '0.013', '-0.04', '0.04'];

interface Ended {
  readonly outcomes: readonly string[];
  readonly accounts: readonly unknown[];
  readonly points: ReadonlyMap<string, string>;
  /** The entries that say what of a late hour no longer reached the account. */
  readonly unreached: number;
  readonly hours: number;
  readonly liquidated: number;
}

const rowsOf = (db: DatabaseSync, sql: string) => db.prepare(sql).all() as Record<string, string | number>[];

/** All that an account is, without how it came there: each fill, each hour, each order, its dollars, margins and coins, and its line. */
async function ended(w: World, outcomes: readonly string[]): Promise<Ended> {
  const db = new DatabaseSync(await w.copy(), { readOnly: true });
  try {
    // Each file gives its fills and orders a name of its own in front.
    const own = String(rowsOf(db, "SELECT v FROM venue WHERE k = 'epoch'")[0]!.v);
    const bodies = (table: string, no: number, by: string) =>
      rowsOf(db, `SELECT body FROM ${table} WHERE account = ${no} ORDER BY ${by}`).map(({ body }) => String(body).replaceAll(own, 'file'));
    const accounts = rowsOf(db, 'SELECT no, state FROM accounts ORDER BY no').map(({ no, state }) => {
      const { owed, sinceOwed, ...is } = thaw<Record<string, unknown>>(String(state).replaceAll(own, 'file'));
      expect([owed, sinceOwed], 'every hour is paid, and nothing is kept for one').toEqual([[], []]);
      return {
        is,
        fills: bodies('fills', Number(no), 'seq'),
        hours: bodies('fundings', Number(no), 'at, ref'),
        orders: bodies('orders', Number(no), 'seq'),
        // One that had to wait for an hour to be paid was signed twice, and each signature has a number of its own.
        left: bodies('withdrawals', Number(no), 'at, nonce').map((body) => body.replace(/"nonce":"\d+"/, '"nonce":"its own"')),
      };
    });
    const count = (sql: string) => Number(rowsOf(db, sql)[0]!.n);
    return {
      outcomes,
      accounts,
      points: new Map(
        rowsOf(db, 'SELECT account, at, value, pnl FROM points').map((p) => [`${p.account} at ${p.at}`, `${p.value} ${p.pnl}`]),
      ),
      unreached: count("SELECT COUNT(*) AS n FROM entries WHERE ref LIKE '%:funding:%'"),
      hours: count('SELECT COUNT(*) AS n FROM fundings'),
      liquidated: count('SELECT COUNT(*) AS n FROM liquidations'),
    };
  } finally {
    db.close();
  }
}

/** One random day. `at once`: each hour is paid the instant it strikes, before anything else happens. `late`: whenever the dice say so. */
async function play(seed: number, pays: 'at once' | 'late', steps: number): Promise<Ended> {
  const d = dice(seed);
  // What only decides when an hour is paid has dice of its own, so that both days are the same day.
  const when = dice(seed + 7_919);
  const w = randomRun();
  const people = [person(`a${seed}`), person(`b${seed}`), person(`c${seed}`)];
  const at = new Map(COINS.map((c) => [c.coin, c.from]));
  let rate = d.pick(RATES);
  const unpublished: (typeof w.rates)[number][] = [];
  const price = (c: (typeof COINS)[number], away: number) => Number((at.get(c.coin)! * (1 + away)).toPrecision(5)).toString();
  const show = (c: (typeof COINS)[number]) => {
    const size = c.size(d.up(60));
    w.book(c.coin, { bid: price(c, -0.0002), ask: price(c, 0.0002), size });
    w.behind(c.coin, (away) => price(c, away), size);
    const now = { mark: price(c, 0), oracle: price(c, 0.0001), funding: rate };
    w.venue.onPrices({ coin: c.coin, ...now, dayOpen: null, openInterest: null, dayBaseVolume: null, dayVolume: null });
  };
  COINS.forEach(show);
  const outcomes: string[] = [];
  let keys = 0;
  const key = () => `owed:${seed}:${++keys}`;
  const takesMoney = (intent: VenueIntent): boolean =>
    intent.kind === 'withdraw' ||
    (intent.kind === 'update_isolated_margin' && intent.direction === 'remove') ||
    (intent.kind === 'place_order' && intent.symbol === 'BTC-USDC' && intent.side === 'buy');
  /** The dollars that can go out of the account, or out of this position's own margin. */
  const canLeave = async ({ account }: Person, symbol: string): Promise<bigint> => {
    const { withdrawable } = (await w.venue.accountSummary(account)).value;
    const own = (await w.venue.positions(account)).value.some((p) => p.symbol === symbol && p.marginMode === 'isolated');
    return withdrawable! + (own ? (await w.venue.isolatedMargin(account, symbol)).value.removable : 0n);
  };
  const act = async (who: Person) => {
    const c = d.pick(COINS);
    const side = d.pick(['buy', 'sell'] as const);
    const other = side === 'buy' ? 'sell' : 'buy';
    const down = side === 'buy' ? -1 : 1;
    const size = c.size(d.up(24));
    const more = { symbol: c.symbol };
    const worst = price(c, side === 'buy' ? 0.05 : -0.05);
    const near = price(c, down * d.next() * 0.01);
    const actionKey = key();
    const intents: (() => VenueIntent)[] = [
      () => market(side, { amount: size, price: worst, ...more, clientOrderKey: actionKey }),
      () => market(side, { amount: size, price: worst, ...more, clientOrderKey: actionKey, reduceOnly: true }),
      () => market(side, { amount: size, price: worst, ...more, clientOrderKey: actionKey, reduceOnly: true }),
      () => order(side, { amount: size, price: near, ...more, clientOrderKey: actionKey }),
      () => ({
        kind: 'place_orders',
        actionKey,
        orders: [
          market(side, { amount: size, price: worst, ...more, clientOrderKey: `${actionKey}:entry` }),
          exit('stop_loss', other, {
            amount: size,
            at: price(c, down * 0.01),
            ...more,
            clientOrderKey: `${actionKey}:stop`,
            parentClientOrderKey: `${actionKey}:entry`,
          }),
        ],
      }),
      () => ({
        kind: 'update_leverage',
        ...more,
        leverageBps: (1 + d.up(10)) * 10_000,
        marginMode: c.coin === 'xyz:TSLA' ? 'isolated' : d.pick(['cross', 'isolated', 'isolated'] as const),
      }),
      () =>
        market(side, {
          amount: size,
          price: price(COINS[0]!, side === 'buy' ? 0.05 : -0.05),
          symbol: 'BTC-USDC',
          clientOrderKey: actionKey,
        }),
      () => ({
        kind: 'withdraw',
        asset: withdrawalAssetOf({}, 'USDC'),
        amount: a(String(2 + d.up(4_000))),
        destination: `0x${'c0'.repeat(20)}`,
        withdrawalKey: actionKey,
      }),
      () => ({
        kind: 'update_isolated_margin',
        ...more,
        direction: d.pick(['add', 'remove'] as const),
        amount: a(String(1 + d.up(300))),
        changeKey: actionKey,
      }),
    ];
    try {
      const intent = d.pick(intents)();
      let outcome = await send(w, who, intent);
      if (outcome.definite && !outcome.accepted && unpublished.length > 0 && takesMoney(intent)) {
        // What an owed hour may still bring can't leave before it is paid. That alone may refuse here what the other day allows, and only until then.
        const before = await canLeave(who, c.symbol);
        await pay(true);
        const after = await canLeave(who, c.symbol);
        outcome = await send(w, who, intent);
        if (outcome.definite && outcome.accepted)
          expect(after, `seed ${seed}: the hours it waited for brought something`).toBeGreaterThan(before);
      }
      outcomes.push(outcome.definite && outcome.accepted ? 'done' : outcome.definite ? outcome.refusal.code : 'unknown');
    } catch (error) {
      if (!(error instanceof Error && error.name === 'VenueRefusalError')) throw error;
      outcomes.push(error.message);
    }
  };

  const pay = async (all: boolean) => {
    const n = all ? unpublished.length : 1 + when.up(unpublished.length);
    w.rates.push(...unpublished.splice(0, n));
    await w.venue.settleFunding();
    await w.venue.settleFunding();
  };
  const strike = async () => {
    const hour = Math.floor(w.now / HOUR) * HOUR + HOUR;
    // The prices are live when it strikes, and nothing of the new hour has happened yet.
    w.now = hour - 60;
    COINS.forEach(show);
    w.now = hour;
    unpublished.push({ timeMs: hour, rate, premium: null });
    if (pays === 'at once') w.rates.push(...unpublished.splice(0));
    w.venue.tick();
    await w.venue.settleFunding();
    await w.venue.settleFunding();
    rate = d.pick(RATES);
  };

  for (let step = 0; step < steps; step++) {
    w.now += 1;
    const roll = d.next();
    const c = d.pick(COINS);
    if (d.next() < 0.06)
      w.venue.credit(d.pick(people).account, { asset: 'USDC', amount: a(String(5 + d.up(3_000))), ref: `84532:owed-${seed}-${step}:0` });
    if (roll < 0.55) await act(d.pick(people));
    else if (roll < 0.8) {
      at.set(c.coin, at.get(c.coin)! * (1 + (d.next() - 0.5) * (d.next() < 0.12 ? 0.4 : 0.03)));
      show(c);
    } else if (roll < 0.86)
      w.trade(c.coin, { px: price(c, (d.next() - 0.5) * 0.01), sz: c.size(d.up(60)), takerSide: d.pick(['buy', 'sell'] as const) });
    else if (roll < 0.95) await strike();
    else {
      w.restart();
      COINS.forEach(show);
    }
    // Two things in one millisecond would share one point of the line, so a payment has one of its own, on both days.
    w.now += 1;
    if (unpublished.length > 0 && when.next() < 0.05) await pay(when.next() < 0.6);
  }
  w.now += 1;
  await pay(true);
  expect(w.warnings).toEqual([]);
  const end = await ended(w, outcomes);
  w.close();
  return end;
}

const SEEDS = Number(process.env.OWED_SEEDS ?? 12);
const FIRST_SEED = Number(process.env.OWED_FIRST_SEED ?? 1);

// Catches: an hour that comes to something else for the account because it was paid later: after a trade, a part that was closed, a margin that
// was moved, a withdrawal, a liquidation or a restart, or while the next hour was owed as well (intafaced#18946).
profiled('owed');
describe('an hour that is paid late leaves every account exactly as if it had been paid the instant it struck', () => {
  const total = { hours: 0, unreached: 0, liquidated: 0, done: 0, points: 0 };
  it.each(Array.from({ length: SEEDS }, (_, i) => FIRST_SEED + i))(
    'seed %i',
    async (seed) => {
      const atOnce = await play(seed, 'at once', 160);
      const late = await play(seed, 'late', 160);
      expect(atOnce.unreached, 'nothing had happened yet when it was paid').toBe(0);
      expect(late.outcomes, `seed ${seed}: what each could do`).toEqual(atOnce.outcomes);
      expect(late.accounts, `seed ${seed}: each account, to the last digit`).toEqual(atOnce.accounts);
      for (const [then, worth] of atOnce.points) {
        const kept = late.points.get(then);
        if (kept === undefined) continue;
        expect(`${then}: ${kept}`, `seed ${seed}: its line`).toBe(`${then}: ${worth}`);
        total.points += 1;
      }
      total.hours += late.hours;
      total.unreached += late.unreached;
      total.liquidated += late.liquidated;
      total.done += late.outcomes.filter((o) => o === 'done').length;
    },
    60_000,
  );

  it('and the days held enough of each to prove it', () => {
    expect(total.hours).toBeGreaterThan(100);
    expect(total.unreached).toBeGreaterThan(5);
    expect(total.liquidated).toBeGreaterThan(10);
    expect(total.done).toBeGreaterThan(200);
    expect(total.points).toBeGreaterThan(100);
  });
});
