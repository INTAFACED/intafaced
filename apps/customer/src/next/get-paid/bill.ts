/** An invoice as somebody fills it in: what it comes to, to the cent, or the one thing that is still missing. */
import { MOST_LINES } from '@intafaced/get-paid-contract';
import { readDollars, type Read } from '../speech/amount.ts';
import type { Lang } from '../speech/speech.ts';
import type { NewOffer } from '../plug/rooms/get-paid.ts';
import { times, total } from './words.ts';

export interface TypedLine {
  readonly words: string;
  readonly count: string;
  readonly each: string;
}
export interface TypedBill {
  readonly to: string;
  readonly lines: readonly TypedLine[];
  /** "2027-01-16", as the field gives it. Until that day is over, where the seller lives. */
  readonly day: string;
}
export { MOST_LINES };
export type Bill = Omit<Extract<NewOffer, { kind: 'invoice' }>, 'opened'>;
/** The same as `titleSchema` takes, and short enough for one line in a wallet. */
const TITLE = 80;

const isBlank = ({ words, each }: TypedLine): boolean => words.trim() === '' && each.trim() === '';
const countOf = (typed: string): number | null => (/^[1-9]\d{0,3}$/.test(typed.trim()) ? Number(typed) : null);

/** The day as the field wants it, so many days from now. */
export function dayIn(days: number, now = Date.now()): string {
  const at = new Date(now),
    day = new Date(at.getFullYear(), at.getMonth(), at.getDate() + days);
  return [
    String(day.getFullYear()).padStart(4, '0'),
    String(day.getMonth() + 1).padStart(2, '0'),
    String(day.getDate()).padStart(2, '0'),
  ].join('-');
}
/** The last second of that day, so that it reads as the day they picked. Null: no such day. */
export function endOf(day: string): number | null {
  const [, y, m, d] = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day) ?? [];
  if (y === undefined || dayIn(0, new Date(Number(y), Number(m) - 1, Number(d)).getTime()) !== day) return null;
  return new Date(Number(y), Number(m) - 1, Number(d) + 1).getTime() - 1000;
}
/** What it is called in a list and in a wallet: what stands on its lines. */
function titleOf(words: readonly string[]): string {
  const all = words.join(' + ');
  return all.length <= TITLE
    ? all
    : `${[...all]
        .slice(0, TITLE - 1)
        .join('')
        .trimEnd()}…`;
}

export interface ReadBill {
  /** What each line costs for one of it, in the order of the form. */
  readonly reads: readonly Read[];
  /** The lines that can be read so far. What they come to is said once all of them can be. */
  readonly lines: Bill['lines'];
  readonly amount: string | null;
  readonly title: string;
  readonly dueAt: number | null;
  /** What is missing. Null, and only then, there is an invoice. */
  readonly no: string | null;
  readonly bill: Bill | null;
}
export function readBill({ to, lines: typed, day }: TypedBill, lang: Lang, now = Date.now()): ReadBill {
  const reads = typed.map((line) => readDollars(line.each, lang)),
    used = typed.flatMap((line, i) => (isBlank(line) ? [] : [{ words: line.words.trim(), count: countOf(line.count), read: reads[i]! }])),
    lines = used.flatMap(({ words, count, read }) => (words && count && read.is === 'one' ? [{ words, count, each: read.amount }] : [])),
    sum = lines.length === 0 || lines.length < used.length ? null : total(lines.map((l) => times(l.each, l.count))),
    fits = sum === null || sum.split('.')[0]!.length <= 12,
    amount = fits ? sum : null,
    title = titleOf(lines.map((l) => l.words)),
    dueAt = endOf(day),
    whom = to.trim(),
    no =
      used.length === 0
        ? 'Add what it’s for and a price.'
        : used.some(({ words }) => words === '')
          ? 'Say what each line is for.'
          : used.some(({ count }) => count === null)
            ? 'Use a whole number for the quantity.'
            : used.some(({ read }) => read.is === 'two')
              ? 'Choose which price you mean.'
              : lines.length < used.length
                ? 'Add a price to each line.'
                : !fits
                  ? 'This total is too large.'
                  : whom === ''
                    ? 'Say who it’s for.'
                    : dueAt === null || dueAt < now
                      ? 'Choose a due date from today on.'
                      : null;
  return {
    reads,
    lines,
    amount,
    title,
    dueAt,
    no,
    bill: no === null && amount !== null && dueAt !== null ? { kind: 'invoice', title, amount, to: whom, lines, dueAt } : null,
  };
}
