/** A list as somebody has it, made into one that the service reads: its first row names the columns. */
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
}
const quoted = (cell: string): string => (/[",;\n\t]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);
