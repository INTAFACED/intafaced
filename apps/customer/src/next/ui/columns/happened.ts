/** What happened, as a list tells it: one line for one thing. */
import type { Line } from '../../plug/money.ts';

/** One line of the list, newest first: one thing that happened, or several payments of funding that stand together. */
export interface Gathered {
  key: string;
  at: number;
  of: readonly Line[];
}
const dayOf = (t: number): string => new Date(t).toDateString(),
  hourOf = (t: number): string => String(Math.floor(t / 3_600_000));

/**
 * The funding of a day is one line and the last of its day: paid every hour, it stood 24 times between what somebody did, and hid it.
 * Who asks for funding alone reads it hour by hour, or each payment.
 */
export function rowsOf(lines: readonly Line[], funding: 'day' | 'hour' | 'each'): Gathered[] {
  const out: Gathered[] = [],
    span = funding === 'hour' ? hourOf : dayOf,
    ends = lines.filter((l) => / closed/.test(l.words));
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
    if (l.what !== 'funding' || funding === 'each') out.push({ key: l.id, at: l.at, of: [l] });
    // what came with the end of a trade belongs to that trade and stands in its story
    else if (funding === 'hour' || !ends.some((e) => e.market === l.market && Math.abs(e.at - l.at) < 60_000)) paid.push(l);
  }
  put();
  return out;
}

/** On how many markets it was paid, and in how many hours. */
export const paidOn = (of: readonly Line[]): { markets: readonly string[]; times: number } => ({
  markets: [...new Set(of.flatMap((l) => (l.market ? [l.market] : [])))],
  times: new Set(of.map((l) => hourOf(l.at))).size,
});
