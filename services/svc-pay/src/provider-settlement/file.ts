import { ProviderSettlementError } from './errors.js';

export interface ProviderSettlementLine {
  readonly lineId: string;
  readonly kind: string;
  readonly paymentRef: string;
  readonly method: string;
  readonly currency: string;
  readonly gross: string;
  readonly fee: string;
  readonly reserveHeld: string;
  readonly net: string;
  readonly valueDate: string;
  readonly heldOn: string | null;
}

export interface ProviderSettlementFile {
  readonly providerId: string;
  readonly fileId: string;
  readonly currency: string;
  readonly payoutTotal: string;
  readonly lines: readonly ProviderSettlementLine[];
}

export interface SettlementFileMeta {
  readonly providerId: string;
  readonly fileId: string;
  readonly currency: string;
  readonly payoutTotal: string;
}

export const SETTLEMENT_FILE_COLUMNS = [
  'line_id',
  'kind',
  'payment_ref',
  'method',
  'currency',
  'gross',
  'fee',
  'reserve_held',
  'net',
  'value_date',
  'held_on',
] as const;

const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

const invalid = (why: string) => new ProviderSettlementError('pay.settlement_file_invalid', `pay.settlement_file_invalid: ${why}`);

function quotedField(row: string, start: number, at: number): { field: string; next: number } {
  let field = '';
  let i = start + 1;
  for (;;) {
    if (i >= row.length) throw invalid(`row ${at}: a quoted field is not closed`);
    if (row[i] === '"' && row[i + 1] === '"') {
      field += '"';
      i += 2;
    } else if (row[i] === '"') {
      i++;
      if (i < row.length && row[i] !== ',') throw invalid(`row ${at}: text after a closing quote`);
      return { field, next: i };
    } else {
      field += row[i];
      i++;
    }
  }
}

function splitRow(row: string, at: number): string[] {
  const out: string[] = [];
  let i = 0;
  for (;;) {
    let field: string;
    if (row[i] === '"') {
      ({ field, next: i } = quotedField(row, i, at));
    } else {
      const end = row.indexOf(',', i);
      field = end === -1 ? row.slice(i) : row.slice(i, end);
      if (field.includes('"')) throw invalid(`row ${at}: a quote inside an unquoted field`);
      i = end === -1 ? row.length : end;
    }
    out.push(field.trim());
    if (i >= row.length) return out;
    i++;
  }
}

function lineOf(fields: readonly string[], at: number): ProviderSettlementLine {
  if (fields.length !== SETTLEMENT_FILE_COLUMNS.length) {
    throw invalid(`row ${at}: ${fields.length} fields, the header has ${SETTLEMENT_FILE_COLUMNS.length}`);
  }
  const [
    lineId = '',
    kind = '',
    paymentRef = '',
    method = '',
    currency = '',
    gross = '',
    fee = '',
    reserveHeld = '',
    net = '',
    valueDate = '',
    heldOn = '',
  ] = fields;
  return { lineId, kind, paymentRef, method, currency, gross, fee, reserveHeld, net, valueDate, heldOn: heldOn === '' ? null : heldOn };
}

export function parseSettlementCsv(meta: SettlementFileMeta, text: unknown): ProviderSettlementFile {
  if (typeof text !== 'string') throw invalid('the file is not text');
  const rows = (text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text)
    .split(/\r?\n/u)
    .map((r, i) => ({ r, at: i + 1 }))
    .filter(({ r }) => r.trim() !== '');
  const head = rows.shift();
  if (!head) throw new ProviderSettlementError('pay.settlement_file_empty');
  const header = splitRow(head.r, head.at).map((h) => h.toLowerCase());
  if (header.length !== SETTLEMENT_FILE_COLUMNS.length || header.some((h, i) => h !== SETTLEMENT_FILE_COLUMNS[i])) {
    throw invalid(`the header must be ${SETTLEMENT_FILE_COLUMNS.join(',')}`);
  }
  if (rows.length === 0) throw new ProviderSettlementError('pay.settlement_file_empty');
  return { ...meta, lines: rows.map(({ r, at }) => lineOf(splitRow(r, at), at)) };
}
