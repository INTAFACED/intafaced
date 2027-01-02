/* oxlint-disable typescript/no-explicit-any -- the exchange answers in open JSON, and a wrong answer is what these tests hand in */
import { expect, it, vi } from 'vitest';
import { weightOf } from '../../src/venue/client.js';
import { readingOf } from '../../src/domain/build.js';
import { TYPICAL } from '../../src/domain/pace.js';
import { DAY, HOUR, SPOT, Trader, type Account } from '../support/trader.js';
import type { Market, Person } from './people.js';
import { live as liveIn, World } from './run.js';

vi.mock('../../src/files/pdf.js', () => ({ pdfOf: () => Buffer.from('a PDF') }));

/**
 * How long a record takes with a small share of the exchange's limit, and that it always comes to an end. Three people of the size of three
 * real addresses. The time is that of the service: it waits as long as in earnest, and the test only skips the waiting.
 */
const MINUTE = 60_000;
type Life = (trader: Trader, market: Market, begin: number) => void;
/** `each` trades a day in every market, seven minutes apart, in and out again. */
const trades =
  (coins: readonly string[], days: number, each: number): Life =>
  (trader, market, begin) => {
    for (let day = 0; day < days; day++)
      for (let n = 0; n < each; n++)
        for (const [i, coin] of coins.entries()) {
          const t = begin + day * DAY + (n * 7 + i + 1) * MINUTE;
          const app = n % 3 === 0 ? { appBps: '5' } : {};
          trader.trade(t, coin, n % 2 === 0 ? 'B' : 'A', market.text(coin, t), coin === 'BTC' ? '0.01' : '0.1', app);
        }
  };
const LIVES: Readonly<Record<string, { readonly days: number; readonly live: Life }>> = {
  // Two trades a day, and a deposit.
  small: { days: 11, live: trades(['ETH'], 11, 2) },
  // A bit over 1,400 trades, no coins.
  middle: { days: 20, live: trades(['BTC', 'ETH'], 20, 36) },
  // Some 240 trades over a hundred days in five markets, positions held over night, coins sent and got.
  'with coins': {
    days: 100,
    live: (trader, market, begin) => {
      const coins = ['BTC', 'ETH', 'xyz:TSLA', 'xyz:GOLD', SPOT];
      for (let day = 1; day < 97; day += 2)
        for (const [i, coin] of coins.entries()) {
          const t = begin + day * DAY + (i * 90 + 5) * MINUTE;
          trader.trade(
            t,
            coin,
            (day - 1) % 4 === 0 ? 'B' : 'A',
            market.text(coin, t),
            coin === SPOT ? '3' : coin === 'BTC' ? '0.01' : '0.1',
          );
          if (coin === SPOT && day === 5) trader.send(t + HOUR, 'HYPE', '1', '20').receive(t + 2 * HOUR, 'HYPE', '1', '20');
        }
    },
  },
};

/** Every world here has the same prices and begins at the same moment, so somebody of one size has the same life in all of them. */
const SEED = 7;
const people = new Map<string, Person>();
function person(name: string, size: string, market: Market, now: number): Person {
  const key = `${name} ${size} ${now}`;
  return people.get(key) ?? people.set(key, personOf(name, LIVES[size]!, market, now)).get(key)!;
}
function personOf(name: string, { days, live }: (typeof LIVES)[string], market: Market, now: number): Person {
  const begin = Math.floor(now / DAY) * DAY - (days + 1) * DAY;
  const whole = new Trader(name, now, market.price).deposit(begin, '20000');
  live(whole, market, begin);
  const known = new Map<number, Trader>();
  const seen = (t: number): Trader => known.get(t) ?? known.set(t, whole.carriedOn(t)).get(t)!;
  const answers = new Map<number, Account>();
  const person: any = {
    address: whole.address,
    at: seen,
    account: (t: number): Account => answers.get(t) ?? answers.set(t, seen(t).shown()).get(t)!,
    isForeign: false,
    quiet: false,
  };
  return person;
}

interface Spent {
  readonly at: number;
  readonly points: number;
  /** What the page says at this moment. */
  readonly left: number | null;
}
const leftIn = (world: World): number | null => {
  const [reading] = world.db.all('records').filter((r) => r.state === 'reading');
  return reading === undefined ? null : world.app.pace.minutesLeft(readingOf(String(reading.address), null));
};
/** What `work` costs at the exchange, by its own price list. Every request counts at the moment its answer is there. */
async function costOf(world: World, work: () => Promise<unknown>): Promise<Spent[]> {
  const spent: Spent[] = [];
  await world.inside(async () => {
    const real = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: { body?: string }) => {
      const response = await real(url, init);
      const { type } = JSON.parse(init?.body ?? '{}') as { type?: string };
      if (type === undefined) return response;
      const rows: unknown = await response.json();
      spent.push({
        at: world.now,
        points: type === 'userDetails' ? 40 : weightOf(type, Array.isArray(rows) ? rows.length : 0),
        left: leftIn(world),
      });
      return { ok: response.ok, status: response.status, headers: response.headers, json: async () => rows };
    }) as never;
    await work();
  });
  return spent;
}
/** The most in any stretch of a minute. */
function fullestMinute(spent: readonly Spent[]): number {
  let [most, sum, from] = [0, 0, 0];
  for (const { at, points } of spent) {
    sum += points;
    while (spent[from]!.at <= at - MINUTE) sum -= spent[from++]!.points;
    most = Math.max(most, sum);
  }
  return most;
}

it.each([150, 400])(
  '%i points a minute are never passed, the clock included, also with servers that are behind or answer wrongly',
  async (share) => {
    for (let seed = 91_000_000; seed < 91_000_008; seed++) {
      const world = new World(seed, new Map(), { share });
      expect(fullestMinute(await costOf(world, () => liveIn(world, () => undefined))), `seed ${seed}`).toBeLessThanOrEqual(share);
    }
  },
);

const took: string[] = [];
/** Somebody of this size, and the exchange with as many venues for perps as the real one has. Each of them is one question at every look. */
function worldOf(name: string, share: number): World {
  const world = new World(SEED, new Map(), { share, people: (market, now) => [person('5a', name, market, now)] });
  const answer = world.venue.answer.bind(world.venue);
  world.venue.answer = (request) => {
    const whole = answer(request);
    const more = [...Array(8)].map((_, i) => `more${i}`);
    if (request.type === 'perpDexs') return [...whole, ...more.map((dex) => ({ name: dex }))];
    if (request.type === 'allPerpMetas')
      return [...whole, ...more.map((dex) => ({ universe: [{ name: `${dex}:X`, szDecimals: 2 }], collateralToken: 0 }))];
    return whole;
  };
  return world;
}
it.each([50, 100, 150, 200, 400].flatMap((share) => Object.keys(LIVES).map((name) => [share, name] as const)))(
  '%i points a minute, %s',
  { timeout: 600_000 },
  async (share, name) => {
    const world = worldOf(name, share);
    const [who] = world.people;
    const begin = world.now;
    const said = world.app.pace.minutesFor(name === 'small' ? TYPICAL.small : TYPICAL.middle)!;
    let outcome: unknown;
    const spent = await costOf(world, async () => (outcome = await world.record(who!, null)));
    const minutes = (world.now - begin) / MINUTE;
    const all = spent.reduce((sum, s) => sum + s.points, 0);
    // In no minute more than the share, the clock included. Only one read alone can cost more: a full page is 120, a look at the account 100.
    const most = fullestMinute(spent);
    took.push(
      `${String(share).padStart(4)}  ${name.padEnd(11)} ${minutes.toFixed(1).padStart(6)} min  ${String(all).padStart(5)} points in ${String(spent.length).padStart(3)} requests, ${most} in the fullest minute, said before: ${said} min`,
    );
    // Nobody knows how many pages there are before all are read. From then on what is said is what it takes, give or take.
    const told = spent.flatMap(({ at, left }) => (left === null ? [] : [[left, (world.now - at) / MINUTE] as const]));
    if (process.env.SHOW) process.stderr.write(`${share} ${name}: ${told.map(([left, is]) => `${left}/${is.toFixed(1)}`).join(' ')}\n`);
    expect(spent[0]!.left).toBeNull();
    for (const [left, is] of told) expect([left, is, left >= is * 0.7 - 1 && left <= is * 1.4 + 2]).toEqual([left, is, true]);
    expect([said, minutes, said >= minutes * 0.75 && said <= minutes * 1.35 + 2]).toEqual([said, minutes, true]);
    expect(outcome).toEqual({ kind: 'signed', wrong: [] });
    expect(most).toBeLessThanOrEqual(Math.max(share, 122));
    // Never more than twice what the points alone would take, and some minutes.
    expect(minutes).toBeLessThan((2 * all) / share + 10);
    if (share === 400 && name === 'with coins') process.stderr.write(`\n${took.join('\n')}\n`);
  },
);

/** A new version of the service, or the power. What is read stays read, so it costs the reads of one look at most and the first minute. */
it.each(['small', 'with coins'])('100 points a minute, %s: a record goes on where a restart has interrupted it', async (name) => {
  const whole = worldOf(name, 100);
  const alone = await costOf(whole, () => whole.record(whole.people[0]!, null));
  const sum = (spent: readonly Spent[]): number => spent.reduce((all, s) => all + s.points, 0);
  const lost: string[] = [];
  for (let at = 3; at < alone.length; at += 4) {
    const world = worldOf(name, 100);
    let outcome: unknown;
    const begin = world.now;
    const spent = await costOf(world, async () => {
      world.interruptAfter = [at];
      outcome = await world.record(world.people[0]!, null);
    });
    expect(outcome).toEqual({ kind: 'signed', wrong: [] });
    expect(fullestMinute(spent)).toBeLessThanOrEqual(122);
    lost.push(`${at}: ${sum(spent) - sum(alone)} points, ${((world.now - begin - (whole.now - begin)) / MINUTE).toFixed(1)} min`);
  }
  process.stderr.write(`${name}, ${alone.length} requests, lost by a restart after\n  ${lost.join('\n  ')}\n`);
});
