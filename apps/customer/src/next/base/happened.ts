/** What happened, as a list tells it: one line for one thing. */
import type { Line } from '../plug/money.ts';

/** One line of the list, newest first: one thing that happened, or several payments of funding that stand together. */
export interface Gathered {
  key: string;
  at: number;
  of: readonly Line[];
}
const dayOf = (t: number): string => new Date(t).toDateString(),
  hourOf = (t: number): string => String(Math.floor(t / 3_600_000));

function hasCloseWithin(sortedAsc: readonly number[], at: number, windowMs: number): boolean {
  let lo = 0,
    hi = sortedAsc.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedAsc[mid]! < at) lo = mid + 1;
    else hi = mid;
  }
  if (lo < sortedAsc.length && sortedAsc[lo]! - at < windowMs) return true;
  if (lo > 0 && at - sortedAsc[lo - 1]! < windowMs) return true;
  return false;
}

/**
 * The funding of a day is one line and the last of its day: paid every hour, it stood 24 times between what somebody did, and hid it.
 * Who asks for funding alone reads it hour by hour, or each payment. `more`: older lines aren't read yet. The last day may then lack some of its
 * funding, and a part of it would look like all of it, so that line comes with the rest of its day.
 */
export function rowsOf(lines: readonly Line[], funding: 'day' | 'hour' | 'each', more = false): Gathered[] {
  const out: Gathered[] = [],
    span = funding === 'hour' ? hourOf : dayOf,
    endsByMarket = new Map<string | null, number[]>();
  if (funding === 'day') {
    for (const l of lines) {
      if (/ closed/.test(l.words)) {
        const list = endsByMarket.get(l.market);
        if (list) list.push(l.at);
        else endsByMarket.set(l.market, [l.at]);
      }
    }
    for (const list of endsByMarket.values()) {
      if (list.length > 1) list.sort((a, b) => a - b);
    }
  }
  let paid: Line[] = [],
    at = '';
  const put = (): void => {
    if (paid.length) out.push({ key: paid.length === 1 ? paid[0]!.id : `paid${at}`, at: paid[0]!.at, of: paid });
    paid = [];
  };
  for (const l of lines) {
    const now = span(l.at);
    if (now !== at) put();
    at = now;
    // what isn't known yet stands by itself, so that the payments beside it keep their sum
    if (l.what !== 'funding' || funding === 'each' || l.pending) out.push({ key: l.id, at: l.at, of: [l] });
    // what came with the end of a trade belongs to that trade and stands in its story
    else {
      const ends = funding === 'day' ? endsByMarket.get(l.market) : undefined;
      if (funding === 'hour' || !ends || !hasCloseWithin(ends, l.at, 60_000)) paid.push(l);
    }
  }
  if (!more || funding !== 'day') put();
  return out;
}

/** On how many markets it was paid, and in how many hours. */
export const paidOn = (of: readonly Line[]): { markets: readonly string[]; times: number } => ({
  markets: [...new Set(of.flatMap((l) => (l.market ? [l.market] : [])))],
  times: new Set(of.map((l) => hourOf(l.at))).size,
});
