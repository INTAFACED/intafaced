import type { VenueFill } from '../../trade';
import type { ActivityItem } from './deps';
import type { SourceLine, VenueFillRecord } from './activity-sources';
import { utcDay } from '../../../shared/time';
import { isPractice } from '../../../shared/practice';

const RISKY = /^[=+\-@\t\r]/;

function cell(value: string, text: boolean): string {
  const safe = text && RISKY.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const CSV_HEADER = ['Date (UTC)', 'Type', 'Direction', 'Asset', 'Amount', 'Counterparty', 'Account', 'Reference', 'Record'] as const;

const signedAmount = (item: Pick<ActivityItem, 'direction' | 'amount'>): string =>
  item.direction === 'out' && !/^0(\.0+)?$/.test(item.amount) ? `-${item.amount}` : item.amount;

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
  return `intafaced-${kind}-${utcDay(now)}.csv`;
}

const utc = (at: string): string => (Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : '');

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

export function tradesCsv(fills: readonly VenueFill[]): string {
  const practice = isPractice();
  return sheet(
    practice ? [...TRADES_CSV_HEADER, 'Money'] : TRADES_CSV_HEADER,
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
      ...(practice ? [['Practice', false] as [string, boolean]] : []),
    ]),
  );
}

const SOURCE_CSV_HEADER = [
  'Date (UTC)',
  'Activity',
  'Source',
  'Direction',
  'Asset',
  'Amount',
  'Status',
  'Reference',
  'Market',
  'Side',
  'Price',
  'Size',
  'Venue fee',
  'Builder fee',
  'Fee asset',
  'Realised PnL',
] as const;

const fillsOf = (line: SourceLine): readonly (VenueFillRecord | null)[] =>
  line.detail?.kind === 'trade' && line.detail.records.length > 0 ? line.detail.records : [null];

export const sourceCsvCount = (lines: readonly SourceLine[]): number => lines.reduce((sum, line) => sum + fillsOf(line).length, 0);

export function sourceCsv(lines: readonly SourceLine[], title: (line: SourceLine) => string, status: (line: SourceLine) => string): string {
  return sheet(
    SOURCE_CSV_HEADER,
    lines.flatMap((line) =>
      fillsOf(line).map((fill) => {
        const amount = fill ? fill.size : line.amount;
        const moved = line.state === 'completed' || line.state === 'set_aside';
        return [
          [utc(fill ? fill.at : line.at), false],
          [title(line), true],
          [line.sourceName, true],
          [line.direction, false],
          [line.baseUnits ? `${line.asset} (base units)` : line.asset, true],
          [moved ? signedAmount({ direction: line.direction, amount }) : amount, false],
          [status(line), true],
          [fill ? fill.fillId : line.ref, true],
          [fill?.market ?? '', true],
          [fill?.side ?? '', false],
          [fill?.price ?? '', false],
          [fill?.size ?? '', false],
          [fill?.venueFee ?? '', false],
          [fill?.builderFee ?? '', false],
          [fill?.feeAsset ?? '', true],
          [fill?.realisedPnl ?? '', false],
        ] as [string, boolean][];
      }),
    ),
  );
}
