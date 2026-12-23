/**
 * What rings, and what the night was. It compares each look at the account with the one before, and rings for facts only: a price that was
 * agreed, a stop that is gone, something new, a forced close, and when it can't see. Minutes it didn't see are never counted as watched.
 */
import type { Missing, Ring, Watch } from './answer';
import { FRESH, type Facts } from './facts';
import type { Calls, Judged } from './judge';
import { parse, shortName, type Amount, type Dir, type MarketId, type Time } from './sums';
import { clockOf, long, money, names, num, pct, some } from './words';

const MINUTE = 60_000;
/** After so long without an answer the sound stops. The words stay. */
export const LOUD = 10 * MINUTE;
/** So long nothing was seen, and that rings too. A line that is back before wakes nobody. */
const LOST = 45_000;
/** Between two looks further apart than this a price can come and go. It still counts as watched, up to a minute, once past prices were asked. */
const CLOSE = 15_000;
/** The trade that closed a position may come a moment after the position is gone. */
const TRADE_WAIT = 10_000;
/** A trade explains for so long why a position is gone. The two come on different ways. */
const EXPLAINS = 5 * MINUTE;
/** After so long the report is old news. */
const REPORT = 16 * 60 * MINUTE;

/** A trade that ended a position. */
export interface Ended {
  id: string;
  market: MarketId;
  at: Time;
  result: Amount;
  by: 'force' | 'stop' | 'target' | 'hand';
}

interface Had {
  market: MarketId;
  dir: Dir;
  size: Amount;
}
export interface Session {
  on: boolean;
  since: Time;
  until: Time;
  /** Up to when what was agreed was found to hold. */
  horizon: Time;
  ended: Time | null;
  calls: Calls;
  had: Had[];
  /** How much of each position its stops covered at the last look. */
  covers: ReadonlyMap<MarketId, Amount>;
  /** The most that waiting orders could open in each market and direction, as agreed or already rung for. */
  waits: Map<string, Amount>;
  /** What was already said, and when it was last true: it is said again only after it had gone away for a minute. */
  told: Map<string, Time>;
  /** When it last looked. */
  looked: Time;
  /** What was wrong at the last look and stayed quiet because a ring was agreed for it, with the markets whose prices ring for it. */
  stood: ReadonlyMap<string, readonly MarketId[]>;
  open: Ring[];
  rang: Ring[];
  gaps: { from: Time; to: Time }[];
  /** Positions that are gone while no closed trade says why, and since when. */
  gone: Map<MarketId, Time>;
  /** Up to here everything was seen. */
  seen: Time;
  blind: Time | null;
  /** The line was lost since then, so that prices came which nobody saw. */
  cut: boolean;
  /** In ms. */
  watched: number;
  missed: number;
  log: { at: Time; words: string }[];
  loud: Time | null;
  rings: number;
}
/** What was missed while it was blind, for whoever can read past prices. */
export interface Gap {
  from: Time;
  to: Time;
  marks: Calls['marks'];
}

const coversOf = ({ answer }: Judged): Session['covers'] => new Map(answer.rows.map(({ market, covers }) => [market, parse(covers)]));
const hadOf = (f: Facts): Had[] => f.positions.map(({ market, dir, size }) => ({ market, dir, size }));
interface Waiting {
  market: MarketId;
  size: Amount;
  ids: string[];
}
/** What waiting orders can open, by market and direction. */
function waitsOf({ opens }: Judged): Map<string, Waiting> {
  const all = new Map<string, Waiting>();
  for (const { id, coin, side, size } of opens) {
    const was = all.get(`${coin} ${side}`);
    all.set(`${coin} ${side}`, { market: coin, size: (was?.size ?? 0n) + size, ids: [...(was?.ids ?? []), id] });
  }
  return all;
}

/** What only the person's own orders change, and never the price: when it comes back it is news at once, if somebody answered the ring before. */
const BY_ORDERS: ReadonlySet<string> = new Set<Missing>(['no stop', 'small stop', 'limit stop', 'unsure stop']);
/** An order has words of its own in `orders`. */
const ofOrders = (what: string): boolean => what === 'opens' || what === 'works';
function stoodOf({ all, answer }: Judged, { marks }: Calls): Session['stood'] {
  const open = new Set(answer.why.map(({ id }) => id));
  return new Map(
    all
      .filter(({ id, what }) => !open.has(id) && !ofOrders(what))
      .map(({ id, market }) => [id, market === null ? Object.keys(marks) : [market]]),
  );
}

export function begin(f: Facts, j: Judged, calls: Calls): Session {
  return {
    on: true,
    since: f.now,
    until: f.until,
    horizon: f.until,
    ended: null,
    calls,
    had: hadOf(f),
    covers: coversOf(j),
    waits: new Map([...waitsOf(j)].map(([key, { size }]) => [key, size])),
    told: new Map([...j.all, ...j.answer.doubts].map(({ id }) => [id, f.now])),
    looked: f.now,
    stood: new Map(),
    open: [],
    rang: [],
    gaps: [],
    gone: new Map(),
    seen: f.seen,
    blind: null,
    cut: false,
    watched: 0,
    missed: 0,
    log: [],
    loud: null,
    rings: 0,
  };
}

function put(s: Session, at: Time, market: MarketId | null, words: string, way: Ring['way'] = null): Ring {
  s.rings += 1;
  const ring: Ring = { id: `ring ${s.rings}`, at, words, market, way };
  s.open.unshift(ring);
  return ring;
}
function ringFor(s: Session, now: Time, about: { market: MarketId | null; words: string; at?: Time; way?: Ring['way'] }): void {
  const ring = put(s, about.at ?? now, about.market, about.words, about.way);
  s.rang.push(ring);
  s.log.push({ at: ring.at, words: ring.words });
  s.loud = now;
}
function drop(s: Session, market: MarketId): void {
  const { [market]: _, ...marks } = s.calls.marks;
  s.calls = { ...s.calls, marks };
}

/** One price. If it was agreed it rings, whatever else can be seen: by the next look it may be gone again. */
export function reached(s: Session, market: MarketId, mark: Amount, now: Time): boolean {
  const call = s.calls.marks[market];
  if (!s.on || call === undefined || (call.up ? mark < call.price : mark > call.price)) return false;
  const words = `${shortName(market)} reached ${num(call.price)}, ${call.half ? 'halfway to its forced close' : '10% from where it was'}.`;
  ringFor(s, now, { market, words, way: call.way });
  drop(s, market);
  return true;
}

const lostWords = (at: Time): string => `I lost sight at ${clockOf(at)}.`;
const blindWords = (from: Time, to: Time): string => `I couldn’t see your account from ${clockOf(from)} to ${clockOf(to)}.`;

/** Counts what was seen since the last look. Gives back a stretch in which a price could have come and gone. */
function count(s: Session, seen: Time): { gap: Gap | null; missed: boolean } {
  const step = seen - s.seen;
  if (step <= 0) return { gap: null, missed: false };
  const unseen = (s.cut || step > CLOSE) && Object.keys(s.calls.marks).length > 0;
  const gap = unseen ? { from: s.seen, to: seen, marks: s.calls.marks } : null;
  s.cut = false;
  const missed = s.blind !== null || step > FRESH;
  if (missed) {
    s.missed += step;
    s.gaps.push({ from: s.seen, to: seen });
    s.log.push({ at: s.seen, words: blindWords(s.seen, seen) });
    if (s.blind === null) put(s, s.seen, null, blindWords(s.seen, seen));
    else {
      const [was, now] = [lostWords(s.blind), blindWords(s.blind, seen)];
      s.open = s.open.map((ring) => (ring.words === was ? { ...ring, words: now } : ring));
    }
  } else s.watched += step;
  s.seen = seen;
  return { gap, missed };
}

/** One look at the account after another, against what the person agreed to. */
class Compare {
  /** Markets that rang in this look: nothing is said twice. */
  private readonly rung = new Set<MarketId>();
  private readonly closed = new Set<MarketId>();
  /** Everything that rang before was answered. */
  private readonly answered: boolean;

  constructor(
    private readonly s: Session,
    private readonly f: Facts,
    private readonly j: Judged,
    /** Up to when everything was seen before this look. */
    private readonly last: Time,
  ) {
    this.answered = s.open.length === 0;
  }

  private ring(market: MarketId | null, words: string, at?: Time): void {
    ringFor(this.s, this.f.now, { market, words, at });
    if (market !== null) this.rung.add(market);
  }

  /** Whether this was already said and still true a minute ago, or for some things at the last look. */
  private told(id: string, atOnce = false): boolean {
    const was = this.s.told.get(id);
    this.s.told.set(id, this.f.now);
    if (was === undefined || was <= this.last - MINUTE) return false;
    return !(atOnce && this.answered && was < this.s.looked);
  }

  /** Closed trades come first: they say why a position is gone. */
  trades(ended: readonly Ended[]): void {
    const { s } = this;
    for (const { id, market, at, result, by } of ended) {
      if (at <= s.since) continue;
      if (this.f.now - at < EXPLAINS) this.closed.add(market);
      if (s.told.has(`trade:${id}`)) continue;
      s.told.set(`trade:${id}`, Infinity);
      const [name, made] = [shortName(market), `${result >= 0n ? '+' : ''}${money(result, this.f.look.market(market)?.money)}`];
      if (by === 'force') this.ring(market, `The exchange closed your ${name} by force: ${made}.`, at);
      else
        s.log.push({ at, words: `Your ${name} closed ${{ stop: 'by its stop', target: 'at its target', hand: 'by hand' }[by]}: ${made}.` });
    }
  }

  positions(): void {
    const { s, f, closed, rung } = this;
    const now = hadOf(f);
    const had = new Map(s.had.map((x) => [x.market, x]));
    for (const { market, dir, size } of now) {
      const was = had.get(market);
      const name = shortName(market);
      if (was === undefined) this.ring(market, `A new ${name} position opened.`);
      else if (was.dir !== dir) this.ring(market, `Your ${name} position turned round.`);
      // After the first time only a tenth more is news again, or a program that builds up slowly would ring all night.
      else if (size * 1000n > was.size * (s.told.has(`grew:${market}`) ? 1100n : 1001n)) {
        s.told.set(`grew:${market}`, Infinity);
        this.ring(market, `Your ${name} position grew.`);
      }
      if (was?.dir !== dir) drop(s, market);
    }
    const here = (market: MarketId): boolean => now.some((x) => x.market === market);
    for (const { market } of s.had) {
      if (here(market)) continue;
      drop(s, market);
      if (!closed.has(market)) s.gone.set(market, f.now);
    }
    // Without a trade it could have been a forced close.
    for (const [market, since] of s.gone) {
      if (closed.has(market) || here(market)) s.gone.delete(market);
      else if (f.now - since > TRADE_WAIT) {
        s.gone.delete(market);
        this.ring(market, `Your ${shortName(market)} position is gone, and I can’t see what closed it.`);
      }
    }
    // One that grows a little at a time is measured against the size it had, not against the last look.
    s.had = now.map((x) => {
      const was = had.get(x.market);
      return was !== undefined && was.dir === x.dir && !rung.has(x.market) && was.size < x.size ? { ...x, size: was.size } : x;
    });
  }

  prices(): void {
    for (const market of Object.keys(this.s.calls.marks)) {
      const mark = this.f.look.mark(market);
      if (mark !== null && reached(this.s, market, mark, this.f.now)) this.rung.add(market);
    }
  }

  /** Stops that were too small already cover less now. The reason is an old one, and still this is news. */
  stops(): void {
    const { s, j, rung } = this;
    for (const { market, missing, covers } of j.answer.rows) {
      const was = s.covers.get(market);
      const now = parse(covers);
      // One that needs no stop had one all the same, and somebody relied on it.
      const known = missing === null || (missing === 'small stop' && s.told.has(`small stop:${market}`));
      if (!known || was === undefined || rung.has(market)) continue;
      if (now * 1000n >= was * 999n || this.told(`covers:${market}:${pct(now, 0)}`)) continue;
      this.ring(market, `The stops of ${shortName(market)} cover only ${pct(now, 0)} of it now, not ${pct(was, 0)}.`);
    }
    s.covers = coversOf(j);
  }

  /** An order that was only replaced is what the person agreed to. One that can open more isn't. */
  orders(): void {
    const { s, f, j } = this;
    const said = (what: string): boolean => j.all.some((x) => x.what === what && s.told.has(x.id));
    const opensSaid = said('opens');
    const fine: string[] = [];
    let fresh = false;
    for (const [key, { market, size, ids }] of waitsOf(j)) {
      const was = s.waits.get(key) ?? 0n;
      if (size * 1000n <= was * 1001n) {
        fine.push(...ids);
        continue;
      }
      const name = names([market]);
      const words =
        was > 0n
          ? `Orders waiting for ${name} can open ${num(size)} now, not ${num(was)}.`
          : `A new order for ${name} waits and can open something while you’re away.`;
      if (opensSaid) ringFor(s, f.now, { market, words });
      s.waits.set(key, size);
      fresh = true;
    }
    if (fine.some((id) => !s.calls.orders.includes(id))) s.calls = { ...s.calls, orders: [...new Set([...s.calls.orders, ...fine])] };
    for (const { id, what } of j.all) if (what === 'opens' && (opensSaid || !fresh)) s.told.set(id, f.now);
    if (!said('works')) return;
    for (const { id, market } of f.works) {
      if (s.calls.orders.includes(id) || s.told.has(`work:${id}`)) continue;
      s.told.set(`work:${id}`, Infinity);
      ringFor(s, f.now, { market, words: `Another order is being worked in ${names([market])} and can add to a position.` });
    }
  }

  /**
   * What was agreed doesn't stand in any more for something it stood in for: past nights that came later say so, or the forced close moved.
   * The reason is an old one, and still this is news. Where its price has rung or its position turned round, that was said.
   */
  lost(): void {
    const { s, f, j } = this;
    const open = new Set(f.positions.map(({ market }) => market));
    for (const { id, what, market, words } of j.answer.why) {
      const stood = s.stood.get(id);
      if (ofOrders(what) || (stood === undefined && !s.told.has(`lost:${id}`))) continue;
      const said = this.told(`lost:${id}`) || stood === undefined;
      const rang = stood?.some((x) => open.has(x) && s.calls.marks[x] === undefined);
      if (!said && !rang && (market === null || !this.rung.has(market))) this.ring(market, words);
    }
    s.stood = stoodOf(j, s.calls);
  }

  /**
   * Whatever is wrong now and wasn't when the person left. What has just rung isn't said twice. An order that can open something is never
   * the consequence of that, so it is always said.
   */
  rest(): void {
    for (const { id, what, market, words } of [...this.j.all, ...this.j.answer.doubts])
      if (!this.told(id, BY_ORDERS.has(what)) && (what === 'opens' || market === null || !this.rung.has(market)))
        ringFor(this.s, this.f.now, { market, words });
  }
}

/** One look. `sight` is null while nothing could be read at all. Gives back what it was blind for, once it sees again. */
export function lookAgain(s: Session, sight: { f: Facts; j: Judged } | null, ended: readonly Ended[], now: Time): Gap | null {
  if (!s.on) return null;
  if (s.seen > now + FRESH) s.seen = now; // the clock of this computer was put back
  if (sight === null || sight.f.blind) {
    if (s.blind === null && now - s.seen > LOST) {
      s.blind = s.seen;
      ringFor(s, now, { market: null, words: lostWords(s.seen) });
    }
    return null;
  }
  const { f, j } = sight;
  const before = s.seen;
  const { gap, missed } = count(s, f.seen);
  s.blind = null;
  const compare = new Compare(s, f, j, missed ? before : now);
  compare.trades(ended);
  compare.positions();
  compare.prices();
  compare.stops();
  compare.orders();
  compare.lost();
  compare.rest();
  s.looked = f.now;
  return gap;
}

const during = ({ from, to }: Gap): string => `between ${clockOf(from)} and ${clockOf(to)}`;
/** Nobody can say whether a price was reached while it was blind. What was agreed for later stays. */
export function unreadRing(s: Session, market: MarketId, gap: Gap, now: Time): void {
  if (s.on) ringFor(s, now, { market, words: `I can’t find out what the ${shortName(market)} price did ${during(gap)}.` });
}
/** A price that was reached while it was blind. */
export function lateRing(s: Session, market: MarketId, gap: Gap, now: Time): void {
  const mark = s.calls.marks[market];
  if (!s.on || mark === undefined) return;
  drop(s, market);
  ringFor(s, now, {
    market,
    way: mark.way,
    words: `${shortName(market)} reached ${num(mark.price)} while I couldn’t see, ${during(gap)}.`,
  });
}

function reportOf(s: Session, now: Time): string | null {
  if (s.on ? now < s.until : s.ended === null || now - s.ended > REPORT) return null;
  const blind = s.missed + (s.blind === null ? 0 : (s.ended ?? now) - s.blind);
  // What closed without a ring.
  const quiet = s.log.filter((x) => !x.words.startsWith('I ') && !s.rang.some(({ at, words }) => at === x.at && words === x.words));
  const head = ((): string => {
    const [first] = s.rang;
    if (first !== undefined)
      return `I rang ${s.rang.length === 1 ? 'once, at' : `${some(s.rang.length, 'time')}, first at`} ${clockOf(first.at)}: ${first.words}`;
    if (quiet.length > 0) return quiet.map(({ words }) => words).join(' ');
    return blind >= MINUTE ? 'Nothing I saw had to ring.' : 'All quiet.';
  })();
  return `${head} I watched ${long(s.watched)}${blind >= MINUTE ? ` and was blind for ${long(blind)}` : ''}.`;
}

export function showWatch(s: Session | null, now: Time): Watch {
  if (s === null)
    return {
      on: false,
      since: null,
      ended: null,
      rang: 0,
      ringTimes: [],
      gaps: [],
      open: [],
      ringing: false,
      blind: null,
      watched: 0,
      missed: 0,
      report: null,
      log: [],
    };
  const end = s.ended ?? now;
  const blind = s.blind === null ? 0 : end - s.blind;
  return {
    on: s.on,
    since: s.since,
    ended: s.ended,
    rang: s.rang.length,
    ringTimes: s.rang.map(({ at }) => at),
    gaps: s.blind === null ? [...s.gaps] : [...s.gaps, { from: s.blind, to: end }],
    open: [...s.open],
    ringing: s.on && s.open.length > 0 && s.loud !== null && now - s.loud < LOUD,
    blind: s.blind,
    watched: Math.floor(s.watched / MINUTE),
    missed: Math.floor((s.missed + blind) / MINUTE),
    report: reportOf(s, now),
    log: [...s.log],
  };
}
