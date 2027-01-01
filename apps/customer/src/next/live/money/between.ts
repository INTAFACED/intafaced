/**
 * What trading had made at the moments between two records of the exchange: from the person's own trades, at the prices the market really had.
 * Nothing is guessed. What they hold now, taken back trade by trade, has to come to what the first one found, a moment counts only when every
 * price it needs is known, and only beside records that say the same. Everywhere else the exchange's own records stand alone.
 */
import { SCALE, sub, times, ZERO, type Scaled } from '../../../data/decimal';
import type { MarketId, Time } from '../../plug';
import { perObject } from '../store';
import { closeAt, near, type Closes } from './closes';
import type { Moved } from './moved';
import { isDollar, type Made } from './past';

export interface Open {
  readonly market: MarketId;
  /** Below zero it is a short. */
  readonly size: Scaled;
  /** Null: nobody says what it costs now, so what it made isn't known either. */
  readonly mark: Scaled | null;
}
export interface BetweenIn {
  readonly now: Time;
  readonly made: readonly Made[];
  /** What the open trades made since the exchange's last record. */
  readonly drift: Scaled;
  readonly open: readonly Open[];
  readonly moved: readonly Moved[];
  readonly closes: (market: MarketId) => readonly Closes[];
  /** How close together the moments stand. Null: only the exchange's own, and the one at which they last looked. */
  readonly every: number | null;
  /** A moment whose prices somebody wrote down: when this person last looked. */
  readonly seen?: { readonly at: Time; readonly price: (market: MarketId) => Scaled | null } | null;
}
/** Less than this explains nothing: rounding, and what the lists leave out. */
const DOLLAR = SCALE;
/** A mark isn't quite the last price. */
const MARK_OFF = 500n;
/** Nearer to a record than this there is nothing to add, unless they traded between it and the moment at which they last looked. */
const BESIDE = 2 * 60_000;
const size = (one: Scaled) => (one < ZERO ? -one : one);

/**
 * Whether everything this person traded comes to what they hold now. Otherwise a trade is missing, and nobody knows what they held before. A trade
 * that began before the list does come to it, when the way back ends at exactly what the exchange says was held before the oldest fill it lists.
 */
export function explains(open: readonly Open[], moved: readonly Moved[]): boolean {
  const traded = tradedOf(moved);
  const now = new Map(open.map((one) => [one.market, one.size]));
  return [...new Set([...traded.keys(), ...now.keys()])].every((market) => {
    const all = traded.get(market);
    const left = (now.get(market) ?? ZERO) - (all?.sum ?? ZERO);
    return left === ZERO || all?.found.includes(left) === true;
  });
}
/** Everything ever traded in each market, bought less sold, and what its oldest fills found: some at once can stand in any order. */
const tradedOf = perObject((moved: readonly Moved[]) => {
  const all = new Map<MarketId, { sum: Scaled; at: Time; found: Scaled[] }>();
  for (const { at, traded } of moved) {
    if (!traded) continue;
    const known = all.get(traded.market) ?? { sum: ZERO, at, found: [] };
    const found = at < known.at ? [] : known.found;
    if (at <= known.at && traded.before !== undefined) found.push(traded.before);
    all.set(traded.market, { sum: known.sum + traded.size, at: Math.min(at, known.at), found });
  }
  return all;
});
/** What trading and funding moved, newest first. */
const tradingOf = perObject((moved: readonly Moved[]) =>
  moved.filter((one) => one.traded || one.funding !== ZERO).sort((a, b) => b.at - a.at),
);

type PreparedEntry =
  | { readonly kind: 'grid'; readonly at: Time; readonly base: Scaled }
  | { readonly kind: 'record'; readonly at: Time; readonly until: Scaled; readonly base: Scaled | null; readonly most: Scaled };

interface WalkKey {
  readonly made: readonly Made[];
  readonly moved: readonly Moved[];
  readonly held: readonly (readonly [MarketId, Scaled])[];
  readonly closes: BetweenIn['closes'];
  readonly every: number | null;
  readonly seen: BetweenIn['seen'];
  readonly lastGrid: number | null;
  readonly hasSeen: boolean;
}

/** The last walk over moves and candles, so steady-state ticks skip re-walking thousands of moves when only live marks or `now` advance. */
export interface BetweenKept {
  walk?: { readonly key: WalkKey; readonly entries: readonly PreparedEntry[] };
  applied?: {
    readonly entries: readonly PreparedEntry[];
    readonly delta: Scaled;
    readonly beside: number;
    readonly is: readonly Made[];
  };
}

const sameWalkKey = (a: WalkKey, b: WalkKey): boolean =>
  a.made === b.made &&
  a.moved === b.moved &&
  a.closes === b.closes &&
  a.every === b.every &&
  a.seen === b.seen &&
  a.lastGrid === b.lastGrid &&
  a.hasSeen === b.hasSeen &&
  a.held.length === b.held.length &&
  a.held.every(([market, amount], i) => market === b.held[i]![0] && amount === b.held[i]![1]);

function prepareWalk(
  first: Time,
  { made, moved, closes, every, seen }: Pick<BetweenIn, 'made' | 'moved' | 'closes' | 'every' | 'seen'>,
  heldInitial: readonly (readonly [MarketId, Scaled])[],
  lastGrid: number | null,
  hasSeen: boolean,
): readonly PreparedEntry[] {
  const records = new Map(made.map((one) => [one.at, one.until]));
  const grid: Time[] = [];
  if (every !== null && lastGrid !== null) {
    const startStep = Math.ceil(first / every);
    for (let step = startStep; step <= lastGrid; step += 1) grid.push(step * every);
  }
  if (hasSeen && seen) grid.push(seen.at);
  const moments = [...new Set([...records.keys(), ...grid])].sort((a, b) => b - a);

  const held = new Map<MarketId, Scaled>(heldInitial);
  const rows = tradingOf(moved);
  let next = 0;
  let later = ZERO;
  /** What the held positions were worth at these prices. Null: one of them isn't known. */
  const worthOf = (price: (market: MarketId) => Scaled | null): Scaled | null => {
    let worth = ZERO;
    for (const [market, amount] of held) {
      const each = price(market);
      if (each === null) return null;
      worth += times(amount, each);
    }
    return worth;
  };

  const entries: PreparedEntry[] = [];
  for (const at of moments) {
    for (; next < rows.length && rows[next]!.at > at; next++) {
      const { traded, fee, funding } = rows[next]!;
      if (traded) {
        const left = (held.get(traded.market) ?? ZERO) - traded.size;
        if (left === ZERO) held.delete(traded.market);
        else held.set(traded.market, left);
        later += traded.paid + (fee && isDollar(fee.asset) ? fee.amount : ZERO);
      }
      later -= funding;
    }
    const until = records.get(at);
    if (until === undefined) {
      const looked = at === seen?.at ? worthOf(seen.price) : null;
      const worth = looked ?? worthOf((market) => closeAt(closes(market), at));
      if (worth !== null) entries.push({ kind: 'grid', at, base: -worth - later });
      continue;
    }
    let most = DOLLAR;
    const worth = worthOf((market) => {
      const one = near(closes(market), at);
      if (one) most += times(size(held.get(market) ?? ZERO), one.off + one.price / MARK_OFF);
      return one?.price ?? null;
    });
    entries.push({ kind: 'record', at, until, base: worth === null ? null : -worth - later, most });
  }
  return entries;
}

export function between({ now, made, drift, open, moved, closes, every, seen }: BetweenIn, kept?: BetweenKept): readonly Made[] {
  const first = made[0]?.at;
  if (first === undefined || !explains(open, moved)) return made;
  let all = ZERO;
  const heldMap = new Map<MarketId, Scaled>();
  for (const { market, size: amount, mark } of open) {
    if (mark === null) return made;
    all += times(amount, mark);
    if (amount !== ZERO) heldMap.set(market, amount);
  }
  const heldInitial = [...heldMap];
  const lastGrid = every === null ? null : Math.ceil(now / every) - 1;
  const hasSeen = Boolean(seen && seen.at > first && seen.at < now);
  const key: WalkKey = { made, moved, held: heldInitial, closes, every, seen, lastGrid, hasSeen };
  let entries: readonly PreparedEntry[];
  if (kept?.walk && sameWalkKey(kept.walk.key, key)) {
    entries = kept.walk.entries;
  } else {
    entries = prepareWalk(first, { made, moved, closes, every, seen }, heldInitial, lastGrid, hasSeen);
    if (kept) kept.walk = { key, entries };
  }

  // somebody left, and seconds later their stop filled: then those seconds are where it was lost
  const isBeside = (record: Time, at: Time): boolean =>
    Math.abs(record - at) < BESIDE &&
    !(at === seen?.at && tradingOf(moved).some((one) => one.at > Math.min(record, at) && one.at <= Math.max(record, at)));
  const delta = sub(all, drift);
  let beside = 0;
  for (const entry of entries) {
    if (entry.kind !== 'record') continue;
    if (now - entry.at < BESIDE) beside += 1;
    else break;
  }
  if (kept?.applied && kept.applied.entries === entries && kept.applied.delta === delta && kept.applied.beside === beside) {
    return kept.applied.is;
  }

  // from now back: the newest stretch ends now, and what they hold now is known
  let newer = { fits: true, at: Infinity };
  let waiting: Made[] = [];
  const out: Made[] = [];
  for (const entry of entries) {
    if (entry.kind === 'grid') {
      if (newer.fits && !isBeside(newer.at, entry.at)) waiting.push({ at: entry.at, until: delta + entry.base });
      continue;
    }
    const fits = now - entry.at < BESIDE || (entry.base !== null && size(delta + entry.base - entry.until) <= entry.most);
    if (fits) out.push(...waiting.filter((one) => !isBeside(entry.at, one.at)));
    out.push({ at: entry.at, until: entry.until });
    waiting = [];
    newer = { fits, at: entry.at };
  }
  const result = out.reverse();
  if (kept) kept.applied = { entries, delta, beside, is: result };
  return result;
}

/** What was worked out for the moments between the records, counted from the beginning of the longest one: the same for as long as the page is open. */
export interface Still {
  whose?: string;
  readonly made: Map<Time, Scaled>;
}
export interface StandsIn {
  readonly now: Time;
  /** The moments that the exchange recorded itself. */
  readonly records: readonly Made[];
  /** What had been made at the end of the record that every `until` counts to. */
  readonly end: Scaled;
  /** The prices of the open trades and the dollars were read at the same moment. */
  readonly together: boolean;
  readonly still: Still;
  /** Whose account it is: what was known of another one is gone. */
  readonly whose: string;
}
/** A move can be listed some minutes after it happened. Older than this, a moment has everything that belongs to it. */
const OVER = 3_600_000;
/**
 * A moment that is over stands still. It is worked out back from now, from the prices of the open trades and from the dollars, and those are two
 * reads: a second apart they put a day of last month some dollars higher or lower. So the first answer from two reads of the same moment stays. It
 * also stays while a trade of this minute isn't on the list yet: then nothing can be worked out, and the day has long been known.
 */
export function stands(found: readonly Made[], { now, records, end, together, still, whose }: StandsIn): readonly Made[] {
  if (still.whose !== whose) {
    still.made.clear();
    still.whose = whose;
  }
  const own = new Set(records.map((one) => one.at));
  const all = new Map(found.map((one) => [one.at, one.until]));
  if (together)
    for (const [at, until] of all) if (!own.has(at) && at < now - OVER && !still.made.has(at)) still.made.set(at, sub(end, until));
  for (const [at, made] of still.made) if (!own.has(at)) all.set(at, sub(end, made));
  return [...all].map(([at, until]) => ({ at, until })).sort((a, b) => a.at - b.at);
}
