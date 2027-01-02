/** A list as somebody has it, made into one that the service reads: its first row names the columns. */

const AN_ADDRESS = /^"?0x[\da-f]{40}"?$/i,
  A_NUMBER = /^"?[^\p{L}]*\d[^\p{L}]*"?$/u;
/**
 * A list that begins with a person gets a first row that names its columns, by what stands in them. It is put over what they wrote, where they see it, so the
 * line numbers they hear about are theirs. Where that isn't sure nothing is added: the service then says what is missing, and nobody guesses an amount.
 */
export function withHeading(text: string): string {
  const list = text.replace(/^\s*\n/, ''),
    first = list.split(/\r?\n/, 1)[0] ?? '',
    by = ['\t', ';', ','].find((one) => first.includes(one));
  if (!by) return list;
  const cells = first.split(by).map((one) => one.trim()),
    at = cells.findIndex((one) => AN_ADDRESS.test(one)),
    numbers = cells.flatMap((one, i) => (i !== at && A_NUMBER.test(one) ? [i] : []));
  if (at < 0 || numbers.length !== 1 || cells.length > 3) return list;
  return `${cells.map((_, i) => (i === at ? 'address' : i === numbers[0] ? 'amount' : 'name')).join(by)}\n${list}`;
}
/** As it stands in the service, to be changed by hand. Quotes keep a comma in a name from being a new column. */
export function listOf(lines: readonly Listed[]): string {
  const named = lines.some((one) => one.reference !== null),
    rows = lines.map((one) => [one.name ?? '', one.address, ...(named ? [one.reference ?? ''] : []), one.amount]);
  return [['name', 'address', ...(named ? ['reference'] : []), 'amount'], ...rows].map((row) => row.map(quoted).join(',')).join('\n');
}
interface Listed {
  readonly name: string | null;
  readonly address: string;
  readonly reference: string | null;
  readonly amount: string;
}
const quoted = (cell: string): string => (/[",;\n\t]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell);
