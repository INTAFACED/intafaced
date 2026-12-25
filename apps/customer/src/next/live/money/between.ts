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
/** Nearer to a record than this there is nothing to add. */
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

export function between({ now, made, drift, open, moved, closes, every, seen }: BetweenIn): readonly Made[] {
  const first = made[0]?.at;
  if (first === undefined || !explains(open, moved)) return made;
  const records = new Map(made.map((one) => [one.at, one.until]));
  const grid: Time[] = [];
  if (every !== null) for (let at = Math.ceil(first / every) * every; at < now; at += every) grid.push(at);
  if (seen && seen.at > first && seen.at < now) grid.push(seen.at);
  const moments = [...new Set([...records.keys(), ...grid])].sort((a, b) => b - a);

  const held = new Map(open.filter((one) => one.size !== ZERO).map((one) => [one.market, one.size]));
  let all = ZERO;
  for (const { size: amount, mark } of open) {
    if (mark === null) return made;
    all += times(amount, mark);
  }
  const rows = tradingOf(moved);
  let next = 0;
  let later = ZERO;
  /** What had been made since then, at these prices. Null: one of them isn't known. */
  const since = (price: (market: MarketId) => Scaled | null): Scaled | null => {
    let worth = ZERO;
    for (const [market, amount] of held) {
      const each = price(market);
      if (each === null) return null;
      worth += times(amount, each);
    }
    return all - worth - later;
  };

  const out: (Made & { readonly fits: boolean | null })[] = [];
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
      const looked = at === seen?.at ? since(seen.price) : null;
      const value = looked ?? since((market) => closeAt(closes(market), at));
      if (value !== null) out.push({ at, until: sub(value, drift), fits: null });
      continue;
    }
    // its last record is this very moment, and what the lists don't explain of it is in `drift`
    if (now - at < BESIDE) {
      out.push({ at, until, fits: true });
      continue;
    }
    let most = DOLLAR;
    const value = since((market) => {
      const one = near(closes(market), at);
      if (one) most += times(size(held.get(market) ?? ZERO), one.off + one.price / MARK_OFF);
      return one?.price ?? null;
    });
    out.push({ at, until, fits: value !== null && size(value - drift - until) <= most });
  }

  // from now back: the newest stretch ends now, and what they hold now is known
  let newer = { fits: true, at: Infinity };
  let waiting: Made[] = [];
  const kept: Made[] = [];
  for (const { at, until, fits } of out) {
    if (fits === null) {
      if (newer.fits && newer.at - at >= BESIDE) waiting.push({ at, until });
      continue;
    }
    if (fits) kept.push(...waiting.filter((one) => one.at - at >= BESIDE));
    kept.push({ at, until });
    waiting = [];
    newer = { fits, at };
  }
  return kept.reverse();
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
