/**
 * The deciding test. Random desks at a venue that loses answers, shows trades late or never, pays too little, stamps trades
 * early, while money comes from elsewhere, splits change and the service is killed. The judge is the pretend venue's own
 * books, which the service never sees.
 *
 *   RANDOM_RUNS=400 RANDOM_SEED=1 npx vitest run test/e2e/random.test.ts
 *
 * A run is repeated with RANDOM_RUNS=1 and its seed. Timing is real, so a repeat follows the same steps, not the same moments.
 */
import { appendFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { abs, compare, formatAmount, parseAmount, type Amount } from '@intafaced/money-math';
import type { DeskView } from '@intafaced/partner-desk-contract';
import type { FullStatement } from '../../src/domain/full-statement.js';
import { CONDITION, CONDITION_EXCEPT, ROUNDINGS, roundedShares } from '../../src/domain/judge.js';
import { STOP_POINTS } from '../../src/env.js';
import { ApiError, type Person, addressOf, newWallet } from '../support/client.js';
import { World, type VenueState } from '../support/world.js';

const RUNS = Number(process.env.RANDOM_RUNS ?? 24);
const FIRST = Number(process.env.RANDOM_SEED ?? 1);
/** 3 with a first seed that 3 divides: only honest desks. 0: the same one again and again. */
const STEP = Number(process.env.RANDOM_STEP ?? 1);
const LANES = Number(process.env.RANDOM_LANES ?? 4);
const LOG = process.env.RANDOM_LOG;
const RUNS_PER_WORLD = 8;
/** As `VENUE_LAG_MS` in the test world. */
const LAG_MS = 4_000;
const DAY = 86_400_000;
const CLOSED = 65_000;
const LISTS = ['orderStatus', 'frontendOpenOrders', 'historicalOrders'];
const FILLS = ['userFillsByTime', 'userFills'];
const COINS = { BTC: { price: '50000', decimals: 5 }, ETH: { price: '4000', decimals: 4 }, SOL: { price: '200', decimals: 2 } } as const;

function randomFrom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const count = {
  runs: 0,
  statements: 0,
  /** What the addresses were told, how often. */
  told: {} as Record<string, number>,
  /** Addresses that were told "matched" or "adds up so far". */
  rowsThatFit: 0,
  /** Of these: the sum is right, and still a trade was not paid, because others paid exactly as much. */
  covered: 0,
  coveredAndOthersNamed: 0,
  /** A closed day with a trade that was not paid and that nobody covered. Each has to be reported. */
  uncovered: 0,
  readings: 0,
  kills: 0,
  ordersAtVenue: 0,
  honestDays: 0,
  honestDaysMatched: 0,
  honestDaysOpen: 0,
  /** Of the honest days, those on which no list was hidden and no server was behind. */
  ordinaryDays: 0,
  ordinaryDaysMatched: 0,
  honestFalseAlarms: 0,
  honestAsked: 0,
  honestAskedMatched: 0,
};
const wrong: string[] = [];
const notMatched = new Map<string, number>();
const refused = new Map<string, number>();
const plain = (reason: string) => reason.replace(/-?[\d.]+ USDC/g, 'x USDC').replace(/^\d+/, 'n');

/** One venue, database and service, used for a few runs one after the other. Its clock only goes forward. */
class Lane {
  world!: World;
  offset = 0;
  rounding = 0;
  blind: string[] = [];
  /** A server that stands still, since when. */
  still = 0;
  /** Days on which the venue hid whole lists, or had servers that were behind. */
  rough = new Set<number>();
  /** Honest desks: the total is read before the clock jumps on, as a service does that reads it once a minute. */
  reads = false;
  steps: string[] = [];
  async open(rounding: string): Promise<void> {
    this.world = await World.open();
    this.offset = 0;
    this.rounding = ROUNDINGS.findIndex((x) => x.name === (rounding === 'from_nominal_fee' ? 'nominal8' : rounding));
    await this.world.set({ rounding });
  }
  now = () => Date.now() + this.offset;
  async advance(ms: number): Promise<void> {
    if (this.still > 0) await this.servers([]);
    if (this.reads) await pause(600);
    this.offset += ms;
    await this.world.set({ clockOffsetMs: this.offset });
  }
  /** The venue's servers, some of them behind. One that stands still is let go again before that is longer than we allow for. */
  async servers(list: (number | 'still')[]): Promise<void> {
    this.still = list.includes('still') ? Date.now() : 0;
    if (list.length > 0) this.rough.add(dayOf(this.now()));
    await this.world.set({ servers: list.map((x) => (x === 'still' ? { standsAt: this.now() } : x)) });
  }
  async hide(lists: string[]): Promise<void> {
    this.blind = lists;
    if (lists.length > 0) this.rough.add(dayOf(this.now()));
    await this.world.set({ blind: lists });
  }
}

const dayOf = (ms: number): number => ms - (ms % DAY);
const query = (day: number): string =>
  `?from=${new Date(day).toISOString().slice(0, 10)}&to=${new Date(day + DAY).toISOString().slice(0, 10)}`;

type Booked = VenueState['books'][number];
const sum = (list: readonly string[]): Amount => list.reduce((t, x) => t + parseAmount(x), 0n);
type Known = ReadonlySet<string>;
/** The trades the service had stored by this moment. */
const storedBy = async (lane: Lane, at: number): Promise<Known> =>
  new Set((await lane.world.sql<{ tid: string }[]>`SELECT tid FROM partner_desk.fills WHERE seen_ms <= ${at}`).map((f) => f.tid));

/** What the venue really credited beyond these trades, at any moment that an answer read then could be about. */
function beyond(state: VenueState, address: string, known: Known, at: number): Set<Amount> {
  const books = state.books.filter((b) => b.address === address);
  const outside = state.outside.filter((o) => o.address === address);
  // The time of a reading is the latest that it can be from, and what it says can be older once more.
  const oldest = at - 2 * LAG_MS - 1_000;
  const events = [...books.map((b) => b.at), ...outside.map((o) => o.at)].filter((t) => t > oldest && t <= at);
  return new Set(
    [oldest, at, ...events].map(
      (t) =>
        sum(books.filter((b) => b.at <= t).map((b) => b.paid)) +
        sum(outside.filter((o) => o.at <= t).map((o) => o.amount)) -
        sum(books.filter((b) => b.at <= t && known.has(String(b.tid))).map((b) => b.owed)),
    ),
  );
}

/** Holds one statement against the venue's books. */
async function hold(lane: Lane, seed: number, s: FullStatement, state: VenueState, askedAt: number): Promise<void> {
  count.statements += 1;
  const [from, to] = [Date.parse(s.from), Date.parse(s.to)];
  const fits = (x: string) => x === 'matched' || x === 'adds_up';
  // A trade that was stored while the statement was worked out may be in it or not.
  const known = [await storedBy(lane, askedAt), await storedBy(lane, Number.MAX_SAFE_INTEGER)];
  for (const { address, check } of s.recipients) {
    count.readings += check.readings;
    const told = [check.result, ...new Set(check.differences.map((d) => d.kind))].join(' ');
    count.told[told] = (count.told[told] ?? 0) + 1;
    if (fits(s.result) && !fits(check.result)) wrong.push(`seed ${seed}: the statement is ${s.result}, ${address} is ${check.result}`);
    if (!fits(check.result)) continue;
    count.rowsThatFit += 1;
    // "So far" proves nothing and says so. What stands beside "matched" is held against the books below.
    if (check.result === 'matched' && !check.reason.includes(CONDITION) && !check.reason.includes(CONDITION_EXCEPT))
      wrong.push(`seed ${seed}: ${check.result} without its condition: ${check.reason}`);
    const agrees = known.some((k) => {
      const [begin, end] = [check.from!, check.to!].map((t) => beyond(state, address, k, Date.parse(t))) as [Set<Amount>, Set<Amount>];
      return [...begin].some((x) => end.has(x));
    });
    if (!agrees) {
      wrong.push(`seed ${seed}: ${check.result} AND THE SUM IS WRONG. ${s.state} ${s.period} ${address} ${JSON.stringify(check)}`);
      if (LOG) await evidence(lane, seed, address, { check, state });
    }
    const short = state.books.filter(
      (b) =>
        b.address === address &&
        b.stamped >= from &&
        b.stamped < to &&
        b.at <= Date.parse(check.to!) &&
        known[0]!.has(String(b.tid)) &&
        b.owed !== b.paid,
    );
    if (short.length === 0) continue;
    count.covered += 1;
    // The promise: each trade is proven as long as nobody else pays this address, except for the orders that are named.
    if (check.result === 'matched' && !state.outside.some((o) => o.address === address) && !check.reason.includes(CONDITION_EXCEPT))
      wrong.push(`seed ${seed}: NOBODY ELSE PAID ${address}, A TRADE WAS NOT PAID, and it says ${check.result}. ${JSON.stringify(check)}`);
    if (check.othersPaid) count.coveredAndOthersNamed += 1;
  }
}

/** All the service knew about an address, next to what really happened. */
async function evidence(lane: Lane, seed: number, address: string, more: object): Promise<void> {
  const trades = await lane.world.sql`
    SELECT f.tid, f.coin, f.filled_ms, f.seen_no, f.seen_ms, o.submitted_ms, o.prepared_ms, o.tif, o.state, o.settled, s.amount::text AS share
    FROM partner_desk.fee_shares s JOIN partner_desk.fills f USING (account, filled_ms, coin, tid) JOIN partner_desk.order_intents o ON o.id = f.order_id
    WHERE s.recipient = ${address} ORDER BY f.filled_ms`;
  const reads = await lane.world.sql`
    SELECT read_started, read_at, begun_no, builder_rewards::text AS total FROM partner_desk.accrual_readings WHERE recipient = ${address} ORDER BY read_at`;
  const { books, outside } = await lane.world.venueState();
  const of = { books: books.filter((b) => b.address === address), outside: outside.filter((o) => o.address === address) };
  appendFileSync(LOG!, `EVIDENCE seed ${seed} ${JSON.stringify({ ...more, state: undefined, ...of, trades, reads })}\n`);
}

/** In a closed day every trade that was not paid, and that nobody covered, is reported, with the time in which it happened. */
async function mustReport(lane: Lane, seed: number, s: FullStatement): Promise<void> {
  const state = await lane.world.venueState();
  const known = await storedBy(lane, Number.MAX_SAFE_INTEGER);
  const [from, to] = [Date.parse(s.from), Date.parse(s.to)];
  for (const { address, check } of s.recipients) {
    const books = state.books.filter((b) => b.address === address);
    if (state.outside.some((o) => o.address === address)) continue;
    if (books.some((b) => !known.has(String(b.tid)) && parseAmount(b.paid) > 0n)) continue;
    const short = books.filter((b) => b.stamped >= from && b.stamped < to && known.has(String(b.tid)) && b.owed !== b.paid);
    if (short.length === 0) continue;
    count.uncovered += 1;
    const less = check.differences.filter((d) => d.kind === 'less');
    const named = short.every((b) =>
      less.some((d) => Date.parse(d.after) <= b.at && b.at <= Date.parse(d.by) && d.trades.some((t) => t.tradeId === String(b.tid))),
    );
    const ids = new Set(less.flatMap((d) => d.trades.map((t) => t.tradeId)));
    const off =
      sum(less.map((d) => d.amount)) -
      sum(books.filter((b) => ids.has(String(b.tid))).map((b) => b.owed)) +
      sum(books.filter((b) => ids.has(String(b.tid))).map((b) => b.paid));
    const right = compare(abs(off), parseAmount('0.000001') * BigInt(ids.size)) <= 0;
    if (check.result === 'mismatch' && named && right) continue;
    wrong.push(`seed ${seed}: NOT PAID AND NOT REPORTED. ${s.state} ${s.period} ${address} ${JSON.stringify(check)}`);
    if (LOG) await evidence(lane, seed, address, { check });
  }
}

async function run(lane: Lane, seed: number): Promise<void> {
  const r = randomFrom(seed);
  const between = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  const chance = (p: number) => r() < p;
  const pick = <T>(list: readonly T[]): T => list[between(0, list.length - 1)]!;
  const { world } = lane;
  // Every third desk is honest: the venue pays all it owes, shows everything in the end, and no other money comes in. Its
  // answers still get lost, its trades are still shown late and stamped early, and our service is still killed.
  const honest = seed % 3 === 0;
  /** And on every third nobody else pays: each missing payment has to be reported. */
  const alone = seed % 3 === 1;
  lane.reads = honest;
  lane.rough.clear();
  const steps: string[] = [];
  lane.steps = steps;
  const attempt = async <T>(what: string, act: () => Promise<T>): Promise<T | null> => {
    steps.push(what);
    try {
      return await act();
    } catch (error) {
      if (!(error instanceof ApiError) && !(error instanceof TypeError)) throw error;
      const code = error instanceof ApiError ? error.code : 'connection';
      steps.push(`  refused: ${code}`);
      const kind = `${what.split(' ')[0]} ${code}`;
      refused.set(kind, (refused.get(kind) ?? 0) + 1);
      return null;
    }
  };
  const payee = async () => {
    const address = addressOf(newWallet());
    await world.give(address, '0');
    return address;
  };
  const split = async () => {
    const people = await Promise.all(Array.from({ length: between(1, 3) }, payee));
    return people.map((address) => ({ address, share: between(1, Math.floor(80_000 / people.length)) }));
  };

  const start = lane.now();
  const leader = await world.person('0');
  let desk: DeskView = await leader.createDesk(`Desk ${seed}`, await split());
  const members: Person[] = [];
  for (let n = between(1, 2); n > 0; n -= 1) members.push(await world.member(desk));
  const resting: { oid: string; size: string; coin: keyof typeof COINS }[] = [];
  const amountOf = (coin: keyof typeof COINS) => {
    const { price, decimals } = COINS[coin];
    // $12 to $3,000: the small ones earn less than a cent.
    return ((chance(0.4) ? between(12, 40) : between(40, 3_000)) / Number(price)).toFixed(decimals);
  };
  let stopAt: (typeof STOP_POINTS)[number] | null = null;

  const ask = async (q = ''): Promise<FullStatement | null> => {
    const at = lane.now();
    const answer = attempt(`statement ${q}`, () => leader.statement(desk.id, q));
    // The service can have run into the stop by itself. Then it never answers.
    const s = await (stopAt === null ? answer : Promise.race([answer, pause(5_000).then(() => null)]));
    if (!s) {
      if (stopAt !== null) await restart();
      return null;
    }
    await hold(lane, seed, s, await world.venueState(), at);
    if (honest) {
      count.honestAsked += 1;
      if (s.result === 'matched' || s.result === 'adds_up') count.honestAskedMatched += 1;
    }
    return s;
  };
  const restart = async (stop?: (typeof STOP_POINTS)[number]) => {
    count.kills += 1;
    // A restart takes longer than an answer may be old here.
    if (lane.still > 0) await lane.servers([]);
    steps.push(`kill${stop ? `, next stop ${stop}` : ''}`);
    await world.restart(stop);
    stopAt = stop ?? null;
  };
  /** Exactly what one trade will owe each address. */
  const owedBy = (coin: keyof typeof COINS, size: string) =>
    desk.split.recipients.map((to) => {
      const [price, amount] = [parseAmount(COINS[coin].price), parseAmount(size)];
      const nominal = (price * amount) / 10n ** 18n / 2_000n;
      const fee = nominal - (nominal % 10n ** 12n);
      const shares = roundedShares({
        price,
        size: amount,
        feeTenthsBp: 50,
        fee,
        share: to.share,
        amount: (fee * BigInt(to.share)) / 100_000n,
      });
      return { address: to.address, amount: formatAmount(shares[lane.rounding]!) };
    });
  const calm = { pieces: 1, answerFor: 0, fillsShownAfterMs: 0, fillsStampedEarlyMs: 0, orderShownAfterMs: 0, staleOpenSize: false };
  /** Money from elsewhere comes first, just as much as a trade will earn that is then not paid. In between, somebody may look. */
  const coverFirst = async (key: string) => {
    steps.push('cover first');
    const coin = pick(['BTC', 'ETH', 'SOL'] as const);
    const { price } = COINS[coin];
    const size = amountOf(coin);
    await world.set(calm);
    const early = chance(0.5) ? between(1, 55_000) : 0;
    const member = pick(members);
    const rests = chance(0.5)
      ? await attempt('resting', () => member.trade(key, { coin, size, limitPrice: String(Number(price) * 0.98), tif: 'Gtc' }))
      : null;
    const prepared = rests ? null : await attempt('prepare', () => member.prepare(key, { coin, size, limitPrice: price }));
    for (const o of owedBy(coin, size)) await world.addRewards(o.address, o.amount);
    if (chance(0.7)) await ask();
    await pause(between(0, 900));
    await lane.advance(between(0, 50_000));
    await world.set({ underpayPercent: 100, fillsStampedEarlyMs: early });
    if (rests?.venueOrderId) await world.fill(rests.venueOrderId, size);
    if (prepared) await attempt('submit', async () => member.submit(prepared.order.id, await member.sign(prepared)));
    await world.set({ underpayPercent: 0, fillsStampedEarlyMs: 0 });
  };
  /** A closing order rests while the position grows, shrinks and grows again. Its parts are shown late, or in an honest world at least in the end. */
  const closeSlowly = async (key: string) => {
    steps.push('close slowly');
    const member = pick(members);
    await world.set(calm);
    await attempt('open', () => member.trade(`${key}-a`, { size: '0.02' }));
    if (chance(0.3)) await world.set({ failing: [`clearinghouseState ${member.address}`] });
    const order = await attempt('close', () =>
      member.trade(`${key}-b`, { side: 'sell', size: '5', limitPrice: '51000', tif: 'Gtc', reduceOnly: true }),
    );
    await world.set({ failing: [] });
    if (!order?.venueOrderId) return;
    for (let i = between(1, 4); i > 0; i -= 1) {
      await world.set({
        fillsShownAfterMs: chance(0.4) ? between(200, 60_000) : 0,
        fillsStampedEarlyMs: chance(0.2) ? between(1, 55_000) : 0,
        ...(honest ? {} : { hideFills: chance(0.15) ? 1 : 0 }),
      });
      if (chance(0.5)) await world.fill(order.venueOrderId, '0.01');
      else await attempt('more', () => member.trade(`${key}-c${i}`, { size: '0.01', side: chance(0.3) ? 'sell' : 'buy' }));
      if (chance(0.3)) await pause(between(50, 700));
    }
    await world.set({ ...calm, hideFills: 0 });
    // Everything that is left, in one go: the position is gone, and with it the order.
    await world.fill(order.venueOrderId, '5');
  };
  /** Somebody without money who only causes refusals. It must not change anything for the desk. */
  const nuisance = async () => {
    steps.push('nuisance');
    const stranger = members[0]!.with(newWallet());
    await attempt('nuisance', async () => (await stranger.signIn()).createDesk('no', [{ address: addressOf(newWallet()), share: 1 }]));
    const poor = await world.person('0');
    await attempt('nuisance', () => poor.join(desk.id, desk.inviteCode));
    await attempt('nuisance', () => poor.trade('no', { size: '1' }));
  };
  const limited = <T>(what: Promise<T>): Promise<T | null> => Promise.race([what.catch(() => null), pause(2_500).then(() => null)]);
  /** With a stop point set, the call never comes back: the process stands still there, and is then killed for real. */
  const trade = async (key: string, order: Parameters<Person['trade']>[1]) => {
    const member = pick(members);
    if (stopAt === null) return attempt(`trade ${JSON.stringify(order)}`, () => member.trade(key, order));
    steps.push(`trade into the stop ${stopAt} ${JSON.stringify(order)}`);
    const answer = await limited(member.trade(key, order));
    await restart();
    return answer;
  };

  const lags = chance(0.5);
  for (let step = 0, last = between(7, 15); step < last; step += 1) {
    if (lane.still > 0 && Date.now() - lane.still > 1_500) await lane.servers([]);
    if (lags && chance(0.4)) {
      steps.push('servers');
      await lane.servers(
        pick([[], [0, between(100, 3_000)], [0, 0, between(100, 3_000), 'still'], [0, 'still']] as (number | 'still')[][]),
      );
    }
    const what = r();
    if (what < 0.42) {
      const coin = pick(['BTC', 'ETH', 'SOL'] as const);
      const { price } = COINS[coin];
      const size = amountOf(coin);
      await world.set({
        pieces: chance(0.4) ? between(2, 5) : 1,
        answer: pick(['dropped', 'html502', 'lost_before_handling'] as const),
        answerFor: chance(0.25) ? 1 : 0,
        fillsShownAfterMs: chance(0.25) ? between(200, 900_000) : 0,
        fillsStampedEarlyMs: chance(0.3) ? between(1, 55_000) : 0,
        orderShownAfterMs: chance(0.1) ? between(200, 5_000) : 0,
        staleOpenSize: chance(0.2),
        ...(honest ? {} : { underpayPercent: chance(0.3) ? pick([1, 10, 50, 100]) : 0, hideFills: chance(0.1) ? 1 : 0 }),
      });
      if (chance(0.15)) await lane.hide(pick([LISTS, FILLS, [...LISTS, ...FILLS]]));
      const before = honest ? null : (await world.venueState()).books.length;
      if (chance(0.2)) {
        const o = await trade(`${seed}-${step}`, { coin, size, limitPrice: String(Number(price) * 0.98), tif: 'Gtc' });
        if (o?.venueOrderId) resting.push({ oid: o.venueOrderId, size, coin });
      } else {
        const closes = chance(0.25);
        await trade(`${seed}-${step}`, { coin, size, limitPrice: price, side: closes ? 'sell' : 'buy', reduceOnly: closes });
      }
      if (before !== null) {
        await world.set({ underpayPercent: 0, hideFills: 0 });
        // Exactly what was held back comes from elsewhere: right away, or after the service had time to look.
        const held = (await world.venueState()).books.slice(before).filter((b) => b.owed !== b.paid);
        if (held.length > 0 && !alone && chance(0.4)) {
          if (chance(0.5)) {
            // Long enough after it that a short total can no longer be an old answer.
            await lane.advance(between(70_000, 600_000));
            await pause(1_200);
          } else if (chance(0.8)) await pause(between(300, 4_000));
          steps.push('cover');
          for (const b of held) await world.addRewards(b.address, formatAmount(parseAmount(b.owed) - parseAmount(b.paid)));
        }
      }
    } else if (what < 0.5 && resting.length > 0) {
      const o = pick(resting);
      steps.push('fill a resting order');
      await world.set({
        fillsShownAfterMs: chance(0.3) ? between(200, 1_200_000) : 0,
        fillsStampedEarlyMs: chance(0.3) ? between(1, 55_000) : 0,
      });
      const { decimals } = COINS[o.coin];
      await world.fill(o.oid, chance(0.5) ? o.size : (Number(o.size) / 2).toFixed(decimals)).catch(() => undefined);
    } else if (what < 0.56) {
      const changed = await attempt('new split', async () => leader.newSplit(desk.id, await split()));
      if (changed) {
        desk = changed;
        for (const m of members)
          await attempt('accept', async () => {
            const { approval } = await m.acceptSplit(desk.id, desk.split.version);
            if (approval) await m.approve(desk.id, approval);
          });
      }
    } else if (what < 0.61 && !honest && !alone) {
      steps.push('outside income');
      await world.addRewards(pick(desk.split.recipients).address, pick(['0.25', '0.0025', '10', `0.${between(1, 999)}`]));
    } else if (what < 0.7) {
      steps.push('clock');
      if (chance(0.25)) await lane.advance(dayOf(lane.now()) + DAY + CLOSED - lane.now());
      else await lane.advance(between(1_000, 1_200_000));
    } else if (what < 0.85 && stopAt === null) {
      if (chance(0.5)) await closeSlowly(`${seed}-${step}`);
      else if (honest || alone || chance(0.2)) await nuisance();
      else await coverFirst(`${seed}-${step}`);
    } else if (what < 0.93) await restart(chance(0.7) ? pick(STOP_POINTS) : undefined);
    else if (lane.blind.length > 0) await lane.hide([]);
    if (chance(0.35)) await ask(chance(0.5) ? '' : query(dayOf(lane.now()) - (chance(0.5) ? DAY : 0)));
    if (chance(0.3)) await pause(between(50, 700));
  }

  // The venue calms down: every list answers again, and what was late is shown. What it hid for good stays hidden.
  if (stopAt !== null) await restart();
  await lane.hide([]);
  await lane.servers([]);
  await world.set({
    answerFor: 0,
    fillsShownAfterMs: 0,
    fillsStampedEarlyMs: 0,
    orderShownAfterMs: 0,
    staleOpenSize: false,
    pieces: 1,
    underpayPercent: 0,
    hideFills: 0,
  });
  await lane.advance(dayOf(lane.now()) + DAY + CLOSED + 1_300_000 - lane.now());
  await pause(2_500);
  for (let day = dayOf(start); day + DAY < lane.now(); day += DAY) {
    if (day > dayOf(start) + 6 * DAY) break;
    let s: FullStatement | null = null;
    for (let i = 0; i < 40; i += 1) {
      s = await ask(query(day));
      if (s?.state === 'closed' && (s.result === 'matched' || i > 6)) break;
      await pause(350);
    }
    if (s?.state === 'closed') await mustReport(lane, seed, s);
    if (!honest || !s) continue;
    count.honestDays += 1;
    const ordinary = !lane.rough.has(day);
    if (ordinary) {
      count.ordinaryDays += 1;
      if (s.result === 'matched') count.ordinaryDaysMatched += 1;
    }
    if (s.state !== 'closed') count.honestDaysOpen += 1;
    if (s.result === 'matched') count.honestDaysMatched += 1;
    else {
      const why = `${ordinary ? 'ORDINARY ' : ''}${s.state} ${s.result}: ${s.ordersWithFillsToCome} orders to come. ${plain(s.warnings[0] ?? s.recipients.find((x) => x.check.result !== 'matched')?.check.reason ?? '')}`;
      notMatched.set(why, (notMatched.get(why) ?? 0) + 1);
      if (LOG) appendFileSync(LOG, `seed ${seed} honest day ${query(day)} ${why}\n  ${steps.join('\n  ')}\n`);
    }
    if (LOG && s.state !== 'closed') {
      const orders = await world.sql`
        SELECT o.id, o.account, o.state, o.tif, o.reduce_only, o.size, o.filled_size, o.answered_size, o.absent_since_ms, o.absent_ms, o.prepared_ms, o.checked_at,
               (SELECT sum(size) FROM partner_desk.fills f WHERE f.order_id = o.id) AS traded FROM partner_desk.order_intents o WHERE desk_id = ${desk.id} AND NOT settled`;
      const accounts = await world.sql`SELECT * FROM partner_desk.accounts WHERE account IN ${world.sql(members.map((m) => m.address))}`;
      const reads = s.recipients.map((x) => [x.check.result, x.check.reason]);
      appendFileSync(
        LOG,
        `OPEN seed ${seed} ${JSON.stringify({ upTo: Date.parse(s.venue_read_at!) - day - DAY, now: lane.now(), orders, accounts, reads })}
`,
      );
    }
    if (LOG && s.result !== 'matched')
      for (const { address, check } of s.recipients.filter((x) => x.check.result !== 'matched'))
        await evidence(lane, seed, address, { check });
    if (s.result === 'mismatch') {
      count.honestFalseAlarms += 1;
      wrong.push(`seed ${seed}: AN HONEST DESK IS TOLD ${s.recipients.map((x) => x.check.reason).join(' ')}`);
    }
  }

  const { orders } = await world.venueState();
  const ids = orders.map((o) => `${o.user} ${o.cloid}`);
  const twice = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (twice.length > 0) wrong.push(`seed ${seed}: ORDER PLACED TWICE ${twice.join()}`);
  count.runs += 1;
  if (LOG && wrong.some((w) => w.startsWith(`seed ${seed}:`)))
    appendFileSync(LOG, `seed ${seed} WRONG\n  ${steps.join('\n  ')}\n${wrong.join('\n')}\n`);
}

it(`${RUNS} random runs, seeds ${FIRST} to ${FIRST + (RUNS - 1) * STEP}`, { timeout: 7_000_000 }, async () => {
  const seeds = Array.from({ length: RUNS }, (_, i) => FIRST + i * STEP);
  await Promise.all(
    Array.from({ length: Math.min(LANES, RUNS) }, async () => {
      const lane = new Lane();
      let used = RUNS_PER_WORLD;
      let open = false;
      const close = async () => {
        if (!open) return;
        open = false;
        count.ordersAtVenue += (await lane.world.venueState()).orders.length;
        await lane.world.close().catch((error: unknown) => wrong.push(`the end of a world: ${String(error)}`));
      };
      try {
        for (let seed = seeds.shift(); seed !== undefined; seed = seeds.shift()) {
          if (used >= RUNS_PER_WORLD) {
            await close();
            await lane.open(['floor8', 'floor6', 'exact', 'from_nominal_fee'][seed % 4]!);
            open = true;
            used = 0;
          }
          used += 1;
          await run(lane, seed).catch(async (error: unknown) => {
            wrong.push(`seed ${seed}: the run itself failed: ${(error as Error).stack ?? String(error)}`.slice(0, 1_500));
            if (LOG) {
              const orders = await lane.world
                .sql`SELECT o.*, (SELECT sum(size) FROM partner_desk.fills f WHERE f.order_id = o.id) AS traded FROM partner_desk.order_intents o ORDER BY prepared_ms DESC LIMIT 12`;
              const splits = await lane.world.sql`SELECT * FROM partner_desk.desk_splits ORDER BY created_at DESC LIMIT 6`.catch(() => []);
              const to = await lane.world.sql`SELECT * FROM partner_desk.desk_split_recipients`;
              appendFileSync(
                LOG,
                `FAILED seed ${seed} ${JSON.stringify({ steps: lane.steps, message: (error as Error).message, orders, splits, to }, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v))}\n`,
              );
            }
          });
          if (LOG) appendFileSync(LOG, `done ${seed} ${JSON.stringify(count)}\n`);
        }
      } finally {
        await close();
      }
    }),
  );
  process.stdout.write(
    `RANDOM seeds ${FIRST} to ${FIRST + RUNS - 1}: ${JSON.stringify(count)}\nHonest days without "matched": ${JSON.stringify([...notMatched], null, 1)}\n`,
  );
  process.stdout.write(`Refused: ${JSON.stringify([...refused])}
Wrong: ${wrong.length}
`);
  expect(wrong).toEqual([]);
  expect(count.runs).toBe(RUNS);
});
