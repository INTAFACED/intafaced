import type { VenueFill } from '../../trade';
import type { ActivityItem } from './deps';
import type { SourceLine } from './activity-sources';

/** A cell that begins with one of these can be run as a formula by a spreadsheet; text cells get a leading apostrophe. */
const RISKY = /^[=+\-@\t\r]/;

function cell(value: string, text: boolean): string {
  const safe = text && RISKY.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export const CSV_HEADER = ['Date (UTC)', 'Type', 'Direction', 'Asset', 'Amount', 'Counterparty', 'Account', 'Reference', 'Record'] as const;

/** The signed amount, exactly as the service sent it: a minus for money out, nothing added or rounded. */
export const signedAmount = (item: Pick<ActivityItem, 'direction' | 'amount'>): string =>
  item.direction === 'out' && !/^0(\.0+)?$/.test(item.amount) ? `-${item.amount}` : item.amount;

/**
 * One statement of the customer's own records. Dates are UTC so the file reads the same everywhere. `typeOf` turns a kind
 * into words the customer would use. Newest first, as listed.
 */
export function activityCsv(items: readonly ActivityItem[], typeOf: (item: ActivityItem) => string): string {
  const lines: string[] = [CSV_HEADER.map((name) => cell(name, false)).join(',')];
  for (const item of items) {
    const when = Number.isFinite(Date.parse(item.postedAt)) ? new Date(item.postedAt).toISOString() : '';
    lines.push(
      [
        cell(when, false),
        cell(typeOf(item), true),
        cell(item.direction === 'in' ? 'in' : 'out', false),
        cell(item.asset, true),
        cell(signedAmount(item), false),
        cell(item.counterparty ? `@${item.counterparty.handle}` : '', true),
        cell(item.spaceName ?? '', true),
        cell(item.txId, true),
        cell(item.id, true),
      ].join(','),
    );
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}

export function csvFileName(now: Date, kind: 'activity' | 'trades' = 'activity'): string {
  return `intafaced-${kind}-${now.toISOString().slice(0, 10)}.csv`;
}

/** A UTC time, or blank when the source sent none that reads as a time. */
const utc = (at: string): string => (Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : '');

/** A sheet: the header and each row's cells, each marked text (escaped against formulas) or a figure (exactly as sent). */
function sheet(header: readonly string[], rows: readonly (readonly [string, boolean])[][]): string {
  const lines = [header.map((name) => cell(name, false)).join(',')];
  for (const row of rows) lines.push(row.map(([value, text]) => cell(value, text)).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

const TRADES_CSV_HEADER = [
  'Time (UTC)',
  'Market',
  'Side',
  'Price',
  'Size',
  'Venue fee',
  'Builder fee',
  'Fee asset',
  'Realised PnL',
  'Role',
  'Fill',
] as const;

/** The venue's fills as shown, one line each: every figure exactly as the venue reported it, nothing rounded or summed. */
export function tradesCsv(fills: readonly VenueFill[]): string {
  return sheet(
    TRADES_CSV_HEADER,
    fills.map((f) => [
      [utc(f.filledAt), false],
      [f.symbol, true],
      [f.side, false],
      [f.price, false],
      [f.amount, false],
      [f.venueFee, false],
      [f.builderFee, false],
      [f.feeAsset, true],
      [f.realisedPnl ?? '', false],
      [f.role, false],
      [f.fillId, true],
    ]),
  );
}

const SOURCE_CSV_HEADER = ['Date (UTC)', 'Activity', 'Source', 'Direction', 'Asset', 'Amount', 'Status', 'Reference'] as const;

/**
 * The launch model's list as shown, one line per row: `title` and `status` are the row's own words on screen. An amount is
 * signed only when it moved or is held, as the row shows it; a failed or uncredited line's amount moved nothing.
 */
export function sourceCsv(lines: readonly SourceLine[], title: (line: SourceLine) => string, status: (line: SourceLine) => string): string {
  return sheet(
    SOURCE_CSV_HEADER,
    lines.map((line) => [
      [utc(line.at), false],
      [title(line), true],
      [line.sourceName, true],
      [line.direction, false],
      [line.baseUnits ? `${line.asset} (base units)` : line.asset, true],
      [line.state === 'completed' || line.state === 'set_aside' ? signedAmount(line) : line.amount, false],
      [status(line), true],
      [line.ref, true],
    ]),
  );
}
