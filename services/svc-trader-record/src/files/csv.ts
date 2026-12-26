import type { RecordEvent, RecordResult } from '@intafaced/trader-record-contract';
import type { SignedBy } from './signed-by.js';
import { aboveRows, NOT_SIGNED, summaryLines } from './summary.js';

const COLUMNS: readonly [string, keyof RecordEvent][] = [
  ['row', 'seq'],
  ['time_utc', 'time'],
  ['type', 'type'],
  ['market', 'market'],
  ['side', 'side'],
  ['size', 'size'],
  ['price', 'price'],
  ['result', 'result'],
  ['hyperliquid_result', 'statedResult'],
  ['hyperliquid_fee', 'venueFee'],
  ['app_fee', 'appFee'],
  ['fee_coin', 'feeToken'],
  ['app', 'app'],
  ['funding', 'funding'],
  ['coin', 'token'],
  ['change', 'change'],
  ['balance_after', 'balanceAfter'],
  ['transaction_hash', 'hash'],
  ['trade_id', 'tradeId'],
  ['note', 'note'],
];

/**
 * Text that a spreadsheet would run as a formula gets a quote in front, whatever stands before the sign. Amounts are ours and stay as
 * they are.
 */
function cell(value: string | number | null): string {
  if (value === null) return '';
  let text = String(value);
  if (
    /^[\s\p{C}]*[=+@\uff1d\uff0b\uff20]/u.test(text) ||
    (/^[\s\p{C}]*[-\uff0d]/u.test(text) && !/^-\d+(\.\d+)?$/.test(text)) ||
    /^[\t\r\n]/.test(text)
  )
    text = `'${text}`;
  return /[",;\r\n\t]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * A trade number has up to 16 digits. Excel takes it for an amount, shows 1.09E+15, and writes that down when the file is saved. With a tab
 * behind it, it stays as it is, and pandas, Python, JavaScript and SQLite still read a number. Tried with the real Excel, 25 December 2026.
 */
const idCell = (id: string | null): string => (id === null ? '' : `"${id}\t"`);

/**
 * For other programs. Lines that start with # are for people, each of them one cell; the header row and everything after it is a plain
 * table. Without `by` it is the unsigned overview: then the first column of every row says so.
 */
export function csvOf(
  address: string,
  {
    result,
    rows,
    by,
  }: { result: Omit<RecordResult, 'signedBy' | 'files' | 'overviews' | 'noFile'>; rows: readonly RecordEvent[]; by: SignedBy | null },
): Buffer {
  const signed = by !== null;
  const note = aboveRows(result);
  const lines = [...summaryLines(address, result, by), '', by?.how ?? NOT_SIGNED, ...(note === null ? [] : [note])].map((line) =>
    cell(`# ${line.replaceAll(/[\r\n]+/g, ' ')}`.trimEnd()),
  );
  const mark = signed ? [] : [NOT_SIGNED];
  lines.push([...(signed ? [] : ['not_signed']), ...COLUMNS.map(([name]) => name)].join(','));
  for (const event of rows)
    lines.push([...mark, ...COLUMNS.map(([, field]) => (field === 'tradeId' ? idCell(event.tradeId) : cell(event[field])))].join(','));
  if (!signed) lines.push(`# ${NOT_SIGNED}`);
  return Buffer.from(`${lines.join('\n')}\n`, 'utf8');
}
