import { describe, expect, it } from 'vitest';
import type { UserVenueAccount } from '@intafaced/venue-contracts';
import type { FetchLike } from './core.js';
import { LongLists, type Line, type LongList } from './long-lists.js';
import { HL_TESTNET_VENUE_ID, HyperliquidTestnetUserVenue } from './venue.js';
import { HyperliquidWalletReads } from './wallet-reads.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = Date.parse('2026-09-01T00:00:00.000Z');
const CAP = 20;

interface Row {
  readonly usdc: string;
  readonly nSamples?: number;
}
type One = Line<Row>;

/** The same figures for the same seed, so a failure can be read again. */
function dice(seed: number) {
  let state = seed + 1;
  const next = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return state / 2 ** 32;
  };
  const upTo = (most: number) => Math.floor(next() * (most + 1));
  return { upTo, chance: (share: number) => next() < share };
}
type Dice = ReturnType<typeof dice>;

/** Eight places, as the venue writes them. */
const amount = (roll: Dice) => `${roll.chance(0.5) ? '-' : ''}${roll.upTo(9_999)}.${String(roll.upTo(99_999_999)).padStart(8, '0')}`;
const units = (text: string) => BigInt(text.replace('.', ''));
const asText = (sum: bigint) => {
  const digits = String(sum < 0n ? -sum : sum).padStart(9, '0');
  return `${sum < 0n ? '-' : ''}${digits.slice(0, -8)}.${digits.slice(-8)}`;
};
const total = (lines: readonly One[]) => lines.reduce((sum, { row }) => sum + units(row.usdc), 0n);

type Kind = 'trades' | 'funding';

/** A venue that answers the way the real one does: a range, its oldest lines first, and never more than `CAP` of them. */
class Venue {
  now = START + 60 * DAY;
  /** How often an answer never comes, and how often a line comes while somebody reads. */
  drops = 0;
  arrives = 0;
  asked = 0;
  atOnce = 0;
  mostAtOnce = 0;
  readonly accounts = new Map<string, One[]>();
  private ids = 0;

  constructor(
    readonly roll: Dice,
    readonly kind: Kind = 'trades',
  ) {}

  tell(who: string, time: number): void {
    const line = { id: `${time}:${(this.ids += 1)}`, time, row: { usdc: amount(this.roll) } };
    this.accounts.set(who, sorted([...this.of(who), line]));
  }

  of(who: string): One[] {
    return this.accounts.get(who) ?? [];
  }

  /** Another amount for a line that `which` picks. */
  correct(who: string, which: (line: One) => boolean): void {
    const lines = this.of(who).filter(which);
    const picked = lines[this.roll.upTo(lines.length - 1)];
    const other = (line: One) => (line === picked ? { ...line, row: { ...line.row, usdc: amount(this.roll) } } : line);
    this.accounts.set(who, this.of(who).map(other));
  }

  /** Every hour's line from before `until` becomes part of its day's line. */
  sumUp(who: string, until: number): void {
    const days = new Map<number, One[]>();
    const rest: One[] = [];
    for (const line of this.of(who)) {
      if (line.time >= until || line.row.nSamples !== undefined) rest.push(line);
      else days.set(Math.floor(line.time / DAY) * DAY, [...(days.get(Math.floor(line.time / DAY) * DAY) ?? []), line]);
    }
    for (const [time, lines] of days) rest.push({ id: `${time}:day`, time, row: { usdc: asText(total(lines)), nSamples: lines.length } });
    this.accounts.set(who, sorted(rest));
  }

  list(who: string): LongList<Row> {
    return {
      key: who,
      from: 0,
      cap: CAP,
      ask: async ({ from, to }) => {
        this.asked += 1;
        this.atOnce += 1;
        this.mostAtOnce = Math.max(this.mostAtOnce, this.atOnce);
        // Answers overtake each other.
        for (let wait = this.roll.upTo(12); wait > 0; wait -= 1) await Promise.resolve();
        this.atOnce -= 1;
        if (this.roll.chance(this.arrives)) this.tell(who, this.now - (this.kind === 'trades' ? this.roll.upTo(1.5 * DAY) : 0));
        if (this.roll.chance(this.drops)) throw new Error('the connection dropped');
        return this.of(who)
          .filter(({ time }) => time >= from && (to === null || time <= to))
          .slice(0, CAP);
      },
      stuck: (at) => new Error(`too many at ${at}`),
      opens: (lines, now) =>
        this.kind === 'trades'
          ? now - 2 * DAY
          : lines.reduce((open, { time, row }) => (row.nSamples === undefined ? Math.min(open, time) : open), now - 14 * DAY),
    };
  }
}
const byId = ({ id, row }: One) => `${id} ${row.usdc}`;
const sorted = (lines: One[]) => [...lines].sort((a, b) => a.time - b.time);

/** Page after page from the first day on, nothing kept: how these lists were read before. */
async function pageAfterPage({ ask }: LongList<Row>): Promise<readonly One[]> {
  const lines = new Map<string, One>();
  for (let from = 0; ; ) {
    const page = await ask({ from, to: null });
    page.forEach((line) => lines.set(line.id, line));
    if (page.length < CAP) return [...lines.values()];
    from = Math.max(...page.map(({ time }) => time));
  }
}

const lists = (venue: Venue, sideBySide = 4, wrong = 0) =>
  new LongLists<Row>({ now: () => venue.now + wrong, sideBySide, keeps: true, sleep: async (ms) => void (venue.now += ms) });

/** One stretch of an account's life, after which its list must be whole again. */
function live(venue: Venue, who: string): void {
  const { roll } = venue;
  const passed = roll.upTo(3 * 24) * HOUR;
  const before = venue.now;
  venue.now += passed + roll.upTo(HOUR);
  const recent = ({ time }: One) => time > venue.now - 1.5 * DAY;
  if (venue.kind === 'funding') {
    for (let time = Math.ceil(before / HOUR) * HOUR; time <= venue.now; time += HOUR) venue.tell(who, time + roll.upTo(90));
    if (roll.chance(0.5)) venue.sumUp(who, Math.floor(venue.now / DAY - 8 - roll.upTo(12)) * DAY);
    return;
  }
  for (let some = roll.upTo(40); some > 0; some -= 1) venue.tell(who, before + roll.upTo(venue.now - before));
  // Late ones, some in the very same moment, and corrected ones.
  for (let some = roll.upTo(3); some > 0; some -= 1) venue.tell(who, venue.now - roll.upTo(1.5 * DAY));
  const last = venue.of(who).at(-1);
  if (last && roll.chance(0.3)) for (let some = roll.upTo(8); some > 0; some -= 1) venue.tell(who, last.time);
  if (venue.of(who).some(recent) && roll.chance(0.5)) venue.correct(who, recent);
  // The venue stops telling the oldest ones, or says something else about one of them.
  if (roll.chance(0.2)) venue.accounts.set(who, venue.of(who).slice(roll.upTo(30)));
  const first = venue.of(who)[CAP - 1];
  if (first && roll.chance(0.2)) venue.correct(who, ({ time }) => time < first.time);
}

function born(seed: number): Venue {
  const roll = dice(seed);
  const venue = new Venue(roll, seed % 2 ? 'funding' : 'trades');
  for (const who of ['ann', 'ben']) {
    const from = START + roll.upTo(50) * DAY;
    if (venue.kind === 'trades') {
      for (let some = roll.upTo(300); some > 0; some -= 1) venue.tell(who, from + roll.upTo(venue.now - from));
      continue;
    }
    for (let time = from; time < venue.now; time += HOUR * (1 + roll.upTo(3))) venue.tell(who, time + roll.upTo(90));
    venue.sumUp(who, venue.now - 10 * DAY);
  }
  return venue;
}

describe('long lists', () => {
  // Catches: a trade or a funding payment left out of a total, or counted twice, because the list wasn't read from its first line on.
  it('tells every line and the same total as reading page after page, whatever happens between and during the reads', async () => {
    let [refused, sums] = [0, 0];
    for (let seed = 0; seed < 80; seed += 1) {
      const venue = born(seed);
      const reader = lists(venue, seed % 3 ? 4 : 1);
      for (let visit = 0; visit < 8; visit += 1) {
        const rough = venue.roll.chance(0.4);
        [venue.drops, venue.arrives] = rough ? [0.1, 0.1] : [0, 0];
        const before = new Map(['ann', 'ben'].map((who) => [who, venue.of(who).map(byId)]));
        // Two people on one machine, one after the other's back: each gets their own, also in the middle of the other's read.
        const visits = ['ann', 'ben', 'ann'].map(async (who) => ({ who, lines: await reader.read(venue.list(who)) }));
        const reads = await Promise.allSettled(visits);
        [venue.drops, venue.arrives] = [0, 0];
        for (const read of reads) {
          if (read.status === 'rejected') {
            expect(String(read.reason)).toContain('the connection dropped');
            refused += 1;
            continue;
          }
          const { who, lines } = read.value;
          const why = `seed ${seed}, visit ${visit}, ${who}`;
          const [told, now] = [lines.map(byId).sort(), venue.of(who).map(byId).sort()];
          if (rough) {
            // What came while it was read may be missing until the next visit, and nothing else.
            const [mine, known] = [new Set(told), new Set(now)];
            expect([mine.size, told.filter((line) => !known.has(line))], why).toEqual([told.length, []]);
            expect(before.get(who)?.filter((line) => !mine.has(line)), why).toEqual([]);
            continue;
          }
          expect(told, why).toEqual(now);
          expect(total(lines), why).toBe(total(await pageAfterPage(venue.list(who))));
          sums += 1;
        }
        live(venue, 'ann');
        if (venue.roll.chance(0.5)) live(venue, 'ben');
      }
    }
    expect(refused).toBeGreaterThan(80);
    expect(sums).toBeGreaterThan(1_000);
  });

  // Catches: years of trades asked for again at every visit.
  it('asks once for what is settled, and after that only for the first page and what came since', async () => {
    const venue = new Venue(dice(1));
    for (let at = 0; at < 1_000; at += 1) venue.tell('ann', START + at * HOUR);
    const reader = lists(venue);
    await reader.read(venue.list('ann'));
    expect(venue.asked).toBeGreaterThan(50);
    expect(venue.mostAtOnce).toBe(4);
    venue.asked = 0;
    venue.tell('ann', venue.now);
    expect(await reader.read(venue.list('ann'))).toHaveLength(1_001);
    expect(venue.asked).toBeLessThan(15);
  });

  // Catches: a try after a dropped connection that starts from the first day again, and so never gets to the end on a bad line.
  it('goes on where a dropped connection stopped it', async () => {
    const venue = new Venue(dice(2));
    for (let at = 0; at < 1_000; at += 1) venue.tell('ann', START + at * HOUR);
    const list = venue.list('ann');
    const reader = lists(venue, 1);
    const ask: typeof list.ask = async (span) => {
      if (venue.asked === 30) throw new Error('dropped');
      return list.ask(span);
    };
    await expect(reader.read({ ...list, ask })).rejects.toThrow('dropped');
    venue.asked = 0;
    expect(await reader.read(list)).toHaveLength(1_000);
    expect(venue.asked).toBeLessThan(35);
    expect(venue.mostAtOnce).toBeLessThanOrEqual(2);
  });

  // Catches: a wrong old line that stays for as long as the app is open.
  it('reads the whole list again after a day, so a line corrected deep in the past is right by then', async () => {
    const venue = new Venue(dice(3));
    for (let at = 0; at < 1_000; at += 1) venue.tell('ann', START + at * HOUR);
    const reader = lists(venue);
    await reader.read(venue.list('ann'));
    const deep = venue.of('ann')[500];
    venue.correct('ann', (line) => line === deep);
    venue.now += DAY;
    expect(total(await reader.read(venue.list('ann')))).toBe(total(venue.of('ann')));
  });

  // Catches: today's trades taken for settled, and the later ones never asked for, on a device whose clock runs ahead.
  it('misses nothing when our own clock is wrong', async () => {
    for (const wrong of [-400 * DAY, -3 * DAY, 3 * DAY, 400 * DAY]) {
      const venue = new Venue(dice(4));
      for (let at = 0; at < 1_000; at += 1) venue.tell('ann', START + at * HOUR);
      const reader = lists(venue, 4, wrong);
      await reader.read(venue.list('ann'));
      venue.tell('ann', START + 1_000 * HOUR);
      expect(await reader.read(venue.list('ann')), String(wrong)).toHaveLength(1_001);
    }
  });

  // Catches: a list handed on as whole although nobody can ask past a moment with more lines than one answer holds.
  it('refuses a list it cannot read to its end', async () => {
    const venue = new Venue(dice(5));
    for (let at = 0; at <= CAP; at += 1) venue.tell('ann', START);
    await expect(lists(venue).read(venue.list('ann'))).rejects.toThrow(`too many at ${START}`);
  });

  // Catches: balances and orders that the venue refuses for a minute, because somebody's old trades took the whole allowance.
  it("leaves the venue's allowance to balances and orders", async () => {
    const venue = new Venue(dice(6));
    const began = venue.now;
    let weight = 0;
    const long = (who: string): LongList<Row> => ({
      ...venue.list(who),
      cap: 2_000,
      ask: async ({ from }) => {
        const many = from > 40 * 2_000 ? 0 : 2_000;
        weight += 20 + many / 20;
        expect(weight).toBeLessThanOrEqual(2_000 + ((venue.now - began) * 1_000) / MINUTE);
        return Array.from({ length: many }, (_, i) => ({ id: `${from + i}`, time: from + i, row: { usdc: '0.00000001' } }));
      },
    });
    const reader = lists(venue);
    const whole = Promise.all([reader.read(long('ann')), reader.read(long('ben'))]);
    // A short list, such as today's trades, is asked for at once.
    void reader.read({ ...venue.list('cat'), from: venue.now - HOUR });
    expect(venue.asked).toBe(1);
    await whole;
    expect(weight).toBeGreaterThan(2_000 * 2);
  });
});


interface Asked {
  readonly type: string;
  readonly user: string;
  readonly startTime: number;
  readonly endTime?: number;
}

/** Two busy accounts at the venue, told in its own words. */
function twoTraders() {
  const roll = dice(7);
  const trades = new Venue(roll);
  const funding = new Venue(roll, 'funding');
  const owners = [`0x${'a'.repeat(40)}`, `0x${'b'.repeat(40)}`];
  for (const [i, who] of owners.entries()) {
    for (let some = 6_000 + i; some > 0; some -= 1) trades.tell(who, START + roll.upTo(trades.now - START));
    for (let time = START; time < funding.now; time += HOUR) funding.tell(who, time + roll.upTo(90));
    funding.sumUp(who, funding.now - 12 * DAY);
  }
  const trade = { coin: 'ETH', px: '2000.5', sz: '0.013', side: 'B', dir: 'Close Short', oid: 1, crossed: true, feeToken: 'USDC' };
  const fill = ({ id, time, row }: One) => ({ ...trade, time, tid: Number(id.split(':')[1]), closedPnl: row.usdc, fee: row.usdc });
  const paid = ({ time, row }: One) => ({ time, delta: { type: 'funding', coin: 'ETH', szi: '-1.5', fundingRate: '0.0000125', ...row } });
  let told = 0;
  const answer = ({ type, user, startTime, endTime = Infinity }: Asked) => {
    const within = ({ time }: One) => time >= startTime && time <= endTime;
    if (type === 'userFillsByTime') return trades.of(user).filter(within).slice(0, 2_000).map(fill);
    if (type === 'userFunding') return funding.of(user).filter(within).slice(0, 500).map(paid);
    if (type === 'meta') return { universe: [{ name: 'ETH', szDecimals: 4, maxLeverage: 25 }] };
    return type === 'spotMeta' ? { tokens: [{ name: 'USDC', szDecimals: 8, weiDecimals: 8, index: 0 }], universe: [] } : [];
  };
  const fetch: FetchLike = async (_url, init) => {
    for (let wait = roll.upTo(12); wait > 0; wait -= 1) await Promise.resolve();
    const page = answer(JSON.parse(init.body));
    if (Array.isArray(page)) told += page.length;
    return { ok: true, status: 200, text: async () => JSON.stringify(page) };
  };
  const later = () => {
    trades.now += 9 * HOUR;
    funding.now = trades.now;
    for (const who of owners) {
      for (let some = 30; some > 0; some -= 1) trades.tell(who, trades.now - roll.upTo(1.5 * DAY));
      funding.tell(who, funding.now - MINUTE);
      funding.sumUp(who, Math.floor(funding.now / DAY - 11) * DAY);
    }
  };
  return { owners, fetch, later, told: () => told, clock: () => new Date(trades.now) };
}

describe('the trades and the funding of a wallet that signed in', () => {
  // Catches: a profit, a fee or a funding total that differs from what the venue tells page after page, or that is somebody else's.
  it('are the same to the last digit as read page after page, for two people and over more than a day', async () => {
    const { owners, fetch, later, told, clock } = twoTraders();
    const mine = new HyperliquidWalletReads({ fetch, clock, warn: () => {} });
    const whole = async (reads: HyperliquidWalletReads | HyperliquidTestnetUserVenue, owner: string) => {
      const account: UserVenueAccount = { venueId: HL_TESTNET_VENUE_ID, owner, subAccount: null };
      const [fills, funding] = await Promise.all([reads.fills(account, new Date(0)), reads.fundingPayments(account, new Date(0))]);
      return { fills: fills.value, funding: funding.value };
    };
    const costs: number[] = [];
    for (let day = 0; day < 3; day += 1) {
      const before = told();
      const both = await Promise.all(owners.map((owner) => whole(mine, owner)));
      costs.push(told() - before);
      for (const [i, owner] of owners.entries()) {
        const pageByPage = await whole(new HyperliquidTestnetUserVenue({ appEnv: 'test', fetch, clock }), owner);
        expect(both[i]).toEqual(pageByPage);
        expect(pageByPage.fills.length).toBe(6_000 + i + day * 30);
      }
      later();
    }
    // After the first time only the first page and what came since: less than half of these lists.
    expect(costs[1]).toBeLessThan((costs[0] ?? 0) / 2);
  });
});
