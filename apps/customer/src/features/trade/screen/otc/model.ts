import type { RfqQuote } from '../rooms/api';
import { compareDecimals, minus, positive, onStep } from '../rooms/math';
import { utcDay } from '../../../../shared/time';

export type Side = 'buy' | 'sell';
export type Lifecycle = 'open' | 'bound' | 'settled' | 'expired' | 'unknown';
export type Operation = 'request' | 'accept' | 'settle' | 'expire';

export function lifecycleOf(quote: Pick<RfqQuote, 'lifecycle' | 'status'>): Lifecycle {
  const word = (quote.lifecycle ?? quote.status).trim().toLowerCase();
  if (word === 'open' || word === 'quoted' || word === 'active') return 'open';
  if (word === 'bound' || word === 'accepted') return 'bound';
  return word === 'settled' || word === 'expired' ? word : 'unknown';
}

export function atOf(iso: string | null | undefined): number | null {
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isNaN(at) ? null : at;
}

export type Countdown = { state: 'firm' | 'past' | 'unreadable'; msLeft: number; text: string };

export function countdownOf(expiresAt: string, now: number): Countdown {
  const at = atOf(expiresAt);
  if (at === null) return { state: 'unreadable', msLeft: 0, text: '—' };
  const msLeft = at - now;
  if (msLeft <= 0) return { state: 'past', msLeft: 0, text: '0:00' };
  const seconds = Math.ceil(msLeft / 1000);
  return { state: 'firm', msLeft, text: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` };
}

export type Phase = 'open' | 'open-late' | 'bound' | 'settled' | 'expired' | 'unknown';

export function phaseOf(quote: Pick<RfqQuote, 'lifecycle' | 'status' | 'expiresAt'>, now: number): Phase {
  const life = lifecycleOf(quote);
  if (life !== 'open') return life;
  return countdownOf(quote.expiresAt, now).state === 'firm' ? 'open' : 'open-late';
}

export type Chip = Lifecycle | 'unconfirmed' | 'time-up';

export function chipOf(
  quote: Pick<RfqQuote, 'quoteId' | 'lifecycle' | 'status' | 'expiresAt'>,
  now: number,
  pendingId: string | null,
): Chip {
  if (pendingId !== null && pendingId === quote.quoteId) return 'unconfirmed';
  const phase = phaseOf(quote, now);
  return phase === 'open-late' ? 'time-up' : phase;
}

export function allowedActions(phase: Phase): readonly ('accept' | 'settle' | 'expire' | 'check')[] {
  return phase === 'open' ? ['accept', 'expire', 'check'] : phase === 'bound' ? ['settle', 'check'] : ['check'];
}

export function costOf(quote: Pick<RfqQuote, 'side' | 'userNotional' | 'midNotional' | 'spreadNotional' | 'spreadBps'>) {
  const buy = quote.side === 'buy';
  const spreadCost = buy ? minus(quote.userNotional, quote.midNotional) : minus(quote.midNotional, quote.userNotional);
  return {
    value: quote.userNotional,
    midValue: quote.midNotional,
    spreadCost,
    spreadReturned: quote.spreadNotional,
    agrees: spreadCost !== null && compareDecimals(spreadCost, quote.spreadNotional) === 0,
    spreadBps: quote.spreadBps,
    feeBps: '0' as const,
    direction: buy ? ('pay' as const) : ('receive' as const),
  };
}

export function verdictOf(operation: Operation, life: Lifecycle): 'done' | 'not-done' | 'unresolved' {
  const accepted = life === 'bound' || life === 'settled';
  if (operation === 'accept') return accepted ? 'done' : life === 'expired' ? 'not-done' : 'unresolved';
  if (operation === 'settle') return life === 'settled' ? 'done' : 'unresolved';
  if (operation === 'expire') return life === 'expired' ? 'done' : accepted ? 'not-done' : 'unresolved';
  return 'unresolved';
}

export const noteSymbol = (operation: Operation, pair: string): string => `${operation}:${pair}`;
export function operationOf(symbol: string): Operation | null {
  const head = symbol.split(':')[0];
  return head === 'request' || head === 'accept' || head === 'settle' || head === 'expire' ? head : null;
}

export type DeskState = 'loading' | 'unreadable' | 'closed' | 'open';
export type RequestBlock =
  'signed-out' | 'desk-loading' | 'desk-unreadable' | 'desk-closed' | 'no-pair' | 'bad-size' | 'off-lot' | 'locked' | 'busy';

export interface RequestDraft {
  signedIn: boolean;
  desk: DeskState;
  pair: string;
  qty: string;
  lot: string | null;
  locked: boolean;
  busy: boolean;
}

export function requestBlock(draft: RequestDraft): RequestBlock | null {
  if (!draft.signedIn) return 'signed-out';
  if (draft.desk !== 'open') return `desk-${draft.desk}`;
  if (draft.locked) return 'locked';
  if (!draft.pair) return 'no-pair';
  if (positive(draft.qty) === null) return 'bad-size';
  if (draft.lot && !onStep(draft.qty, draft.lot)) return 'off-lot';
  return draft.busy ? 'busy' : null;
}

export const sameAsk = (q: RfqQuote, base: string, quote: string, side: Side, qty: string): boolean =>
  q.baseAsset === base && q.quoteAsset === quote && q.side === side && compareDecimals(q.qty, qty) === 0;

const CSV_CELLS: readonly [string, (q: RfqQuote) => string | null | undefined, boolean?][] = [
  ['quoteId', (q) => q.quoteId, true],
  ['lifecycle', (q) => lifecycleOf(q)],
  ['side', (q) => q.side],
  ['baseAsset', (q) => q.baseAsset, true],
  ['quoteAsset', (q) => q.quoteAsset, true],
  ['qty', (q) => q.qty],
  ['quotedPrice', (q) => q.quotedPrice],
  ['midPrice', (q) => q.midPrice],
  ['valueIncludingSpread', (q) => q.userNotional],
  ['midValue', (q) => q.midNotional],
  ['spreadBps', (q) => String(q.spreadBps)],
  ['counterparty', (q) => q.counterparty, true],
  ['counterpartyId', (q) => q.counterpartyId, true],
  ['createdAt', (q) => q.createdAt, true],
  ['expiresAt', (q) => q.expiresAt, true],
  ['acceptedAt', (q) => q.acceptedAt, true],
  ['fillPrice', (q) => q.fillPrice, false],
];
export const CSV_COLUMNS = [...CSV_CELLS.map(([name]) => name), 'readAt'];

export function csvCell(value: string | null | undefined, text = false): string {
  if (value === null || value === undefined) return '';
  const safe = text && /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export interface ReadQuote {
  quote: RfqQuote;
  readAt: number;
}

export function buildCsv(rows: readonly ReadQuote[]): string {
  const lines = rows.map(({ quote, readAt }) =>
    [
      ...CSV_CELLS.map(([, cell, text]) => (text === undefined ? (cell(quote) as string) : csvCell(cell(quote), text))),
      new Date(readAt).toISOString(),
    ].join(','),
  );
  return [CSV_COLUMNS.join(','), ...lines].join('\r\n') + '\r\n';
}

export const csvFileName = (at: number): string => `quotes-read-${utcDay(at)}.csv`;
