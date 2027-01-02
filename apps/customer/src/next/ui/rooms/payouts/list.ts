/** A list as somebody has it, made into one that the service reads: its first row names the columns. */
import { fieldReads, unsureIn } from '../../../base/command/field-number.ts';
import { plainly } from '../../../base/command/number-read.ts';
import type { ListText } from '../../../plug/rooms/payouts.ts';

const AN_ADDRESS = /^"?0x[\da-f]{40}"?$/i,
  A_NUMBER = /^"?[^\p{L}]*\d[^\p{L}]*"?$/u;
/**
 * A list that begins with a person gets a first row that names its columns, by what stands in them. It goes beside what they
 * wrote and not into it, so the line numbers they hear about are theirs. Where that isn't sure nothing is added: the service then
 * says what is missing, and nobody guesses an amount.
 */
export function withHeading(csv: string): ListText {
  const first = csv.split(/\r?\n/).find((one) => one.trim() !== '') ?? '',
    by = ['\t', ';', ','].find((one) => first.includes(one));
  if (!by) return { csv };
  const cells = first.split(by).map((one) => one.trim()),
    at = cells.findIndex((one) => AN_ADDRESS.test(one)),
    numbers = cells.flatMap((one, i) => (i !== at && A_NUMBER.test(one) ? [i] : []));
  if (at < 0 || numbers.length !== 1 || cells.length > 3) return { csv };
  return { csv, heading: cells.map((_, i) => (i === at ? 'address' : i === numbers[0] ? 'amount' : 'name')).join(by) };
}
const OURS = [false, true].map((named) => headingOf(named));
function headingOf(named: boolean): string {
  return ['name', 'address', ...(named ? ['reference'] : []), 'amount'].join(',');
}
/** The same for a list that `listOf` wrote out: the first row it has is ours and not theirs, so it is no line of theirs either. */
export function changedList(text: string): ListText {
  const [first = '', ...rest] = text.split('\n');
  return OURS.includes(first) && rest.some((one) => one.trim() !== '') ? { csv: rest.join('\n'), heading: first } : withHeading(text);
}
/** As it stands in the service, to be changed by hand. Quotes keep a comma in a name from being a new column. */
export function listOf(lines: readonly Listed[]): string {
  const named = lines.some((one) => one.reference !== null),
    rows = lines.map((one) => [one.name ?? '', one.address, ...(named ? [one.reference ?? ''] : []), one.amount]);
  return [headingOf(named), ...rows.map((row) => row.map(quoted).join(','))].join('\n');
}
interface Listed {
  readonly name: string | null;
  readonly address: string;
  readonly reference: string | null;
  readonly amount: string;
  /** The service has read it already: the third digit of "58.068" is a part of a cent, whatever the other lines say. */
  readonly isRead?: boolean;
}
const quoted = (cell: string): string => (/[",;\n\t]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);

type Mark = '.' | ',';
/** One point or comma before three digits. */
const DOUBTFUL = /^[1-9]\d{0,2}([.,])\d{3}$/;
/** Whether an amount on a list can be one or a thousand. */
export const canBeTwo = (amount: string): boolean => DOUBTFUL.test(bare(amount));
/** An amount without the word or the sign for dollars beside it. */
const bare = (amount: string): string => amount.trim().replace(/^(?:us)?\$\s*|\s*(?:\$|usdc?)$/gi, '');
/** What stands before its cents, where an amount leaves no doubt about that: "1.250,50", "12,50" and "1.250.000" all say a comma. */
function pointOf(amount: string): Mark | null {
  const marks = amount.match(/[.,]/g) ?? [],
    last = marks.at(-1) as Mark | undefined;
  if (!last || DOUBTFUL.test(amount) || !/^\d/.test(amount)) return null;
  return marks.length > 1 && marks.every((one) => one === last) ? (last === '.' ? ',' : '.') : last;
}
/**
 * The amounts of a whole list in the form the service takes. Nobody can be asked line by line, and one list has one form: "1.000" is a thousand where
 * another line says "12,50". Where no line shows it, or the lines would make it one dollar, `asks` is such an amount, and the answer holds for every one
 * written like it. Until then it stays as it was written, which the service refuses, and so does whatever can't be read here. "1.000" is asked before
 * "58.068": with both its answers somebody can be paid.
 */
export function oneForm<T extends Listed>(lines: readonly T[], isThousand?: boolean): { lines: readonly T[]; asks: string | null } {
  const points = new Set(lines.flatMap(({ amount }) => pointOf(bare(amount)) ?? [])),
    [point] = points.size === 1 ? points : [];
  // "1,000" without any other sign is a thousand, as in every field of the app.
  const isLarge = (amount: string, mark: string): boolean =>
      point ? point !== mark : points.size === 0 && unsureIn(fieldReads(amount, 'dollars')) === null,
    open = lines.flatMap(({ amount: written, isRead }) => {
      const amount = bare(written),
        mark = DOUBTFUL.exec(amount)?.[1];
      return mark && !isRead && !isLarge(amount, mark) ? [amount] : [];
    }),
    asks = open.find((one) => one.endsWith('0')) ?? open[0] ?? null;
  const read = ({ amount: written, isRead }: T): string => {
    const amount = bare(written),
      mark = DOUBTFUL.exec(amount)?.[1],
      plain = plainly(amount);
    if (!mark) return /^\d+(?:\.\d+)?$/.test(plain) ? plain : written;
    const large = amount.replace(mark, ''),
      small = amount.replace(mark, '.'),
      // With a fourth digit "58.068" has one reading left, and the service says that parts of a cent can't be paid.
      once = small.endsWith('0') ? trimmed(small) : `${small}0`;
    if (isRead) return once;
    if (isLarge(amount, mark)) return large;
    if (isThousand === undefined || !asks?.includes(mark)) return written;
    return isThousand ? large : once;
  };
  const out = lines.map((one) => ({ ...one, amount: read(one) }));
  return { lines: out, asks: isThousand === undefined ? asks : null };
}
const trimmed = (amount: string): string => amount.replace(/\.?0+$/, '');
