import { formatWhen } from '@/lib/as-of';
import { formatCell } from './model';
import type { CellKind, ReadData, ReadSpec } from './types';

const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NEGATIVE_NUMBER = /^-\d+(\.\d+)?%?$/;
const NUMERIC_KINDS: readonly CellKind[] = ['int', 'amount', 'bps'];

function csvField(text: string, kind: CellKind = 'text'): string {
  const plainNumber = NUMERIC_KINDS.includes(kind) && PLAIN_NEGATIVE_NUMBER.test(text);
  const guarded = FORMULA_START.test(text) && !plainNumber ? `'${text}` : text;
  return /[",\r\n]/.test(guarded) || guarded !== guarded.trim() ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

const CSV_NEWLINE = '\r\n';

export function listToCsv(spec: ReadSpec, data: Extract<ReadData, { shape: 'list' }>): string {
  const labels = data.rows[0]?.cells.map((c) => c.label) ?? spec.columns.map((c) => c.label);
  const header = labels.map((label) => csvField(label)).join(',');
  const lines = data.rows.map((row) =>
    row.cells.map((cell) => (cell.value === null ? '' : csvField(formatCell(cell), cell.kind))).join(','),
  );
  return [header, ...lines].join(CSV_NEWLINE) + CSV_NEWLINE;
}

function stamp(asOf: string): string {
  const ms = Date.parse(asOf);
  if (!Number.isFinite(ms)) return 'time-unknown';
  return `${new Date(ms).toISOString().slice(0, 19).replace(/:/g, '-')}Z`;
}

export function csvFilename(readId: string, asOf: string): string {
  const slug =
    readId
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'desk';
  return `${slug}_rows-shown_as-of_${stamp(asOf)}.csv`;
}

export function exportNote(rows: number, pageFull: boolean, page: number | undefined, asOf: string, exact = false): string {
  const noun = rows === 1 ? 'row' : 'rows';
  const base = `Exports the ${rows} ${noun} shown above (not a full table export), as read at ${formatWhen(asOf)}.`;
  if (exact) return pageFull ? `${base} More rows exist that are not in the file until “Next 50” has read them.` : base;
  return pageFull && page !== undefined
    ? `${base} This read is capped at ${page} rows and the page is full, so more rows may exist that are not in the file.`
    : base;
}
