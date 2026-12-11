import { formatAmount, parseAmount } from '../../../../shared/money';
import type { LedgerEntry } from '../../trade-api';

export type LedgerKindKey =
  | 'Ledger kind fill'
  | 'Ledger kind fee'
  | 'Ledger kind hold'
  | 'Ledger kind amend'
  | 'Ledger kind release'
  | 'Ledger kind deposit'
  | 'Ledger kind withdrawal'
  | 'Ledger kind reward'
  | 'Ledger kind other';

const KINDS: Record<string, LedgerKindKey> = {
  'trade.fill': 'Ledger kind fill',
  'trade.fill.mm_maker': 'Ledger kind fill',
  'trade.fill.buyback': 'Ledger kind fill',
  'trade.fee': 'Ledger kind fee',
  'order.hold': 'Ledger kind hold',
  'order.hold.amend': 'Ledger kind amend',
  'order.hold.released': 'Ledger kind release',
  'campaigns.task.reward': 'Ledger kind reward',
};
export function ledgerKindKey(e: Pick<LedgerEntry, 'type'>): LedgerKindKey {
  const known = KINDS[e.type];
  if (known) return known;
  if (e.type.startsWith('deposit')) return 'Ledger kind deposit';
  if (e.type.startsWith('withdraw')) return 'Ledger kind withdrawal';
  return 'Ledger kind other';
}

export function sumByAsset(entries: readonly LedgerEntry[]): Map<string, string> {
  const sums = new Map<string, bigint>();
  for (const e of entries) {
    const amount = parseAmount(e.amount);
    sums.set(e.currency, (sums.get(e.currency) ?? 0n) + (e.direction === 'in' ? amount : -amount));
  }
  return new Map([...sums].sort(([a], [b]) => a.localeCompare(b)).map(([asset, sum]) => [asset, formatAmount(sum)]));
}

export function sameAmount(a: string, b: string): boolean {
  return parseAmount(a) === parseAmount(b);
}

export function dayStart(day: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const at = new Date(`${day}T00:00:00.000Z`);
  return Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== day ? null : at;
}

export type StatementRange = { from: string; to: string; requestKey: string; endsToday: boolean };

const DAY_MS = 24 * 60 * 60 * 1000;
const SETTLE_MS = 60_000;

export function todayEnd(asOf: Date): Date {
  return new Date(Math.floor((asOf.getTime() - SETTLE_MS) / 60_000) * 60_000);
}

export function statementRange(
  fromDay: string,
  toDay: string,
  asOf: Date,
): { ok: true; range: StatementRange } | { ok: false; why: 'days' | 'order' | 'future' } {
  const start = dayStart(fromDay);
  const last = dayStart(toDay);
  if (!start || !last) return { ok: false, why: 'days' };
  if (last < start) return { ok: false, why: 'order' };
  const dayAfter = new Date(last.getTime() + DAY_MS);
  const minute = todayEnd(asOf);
  const todayStart = Math.floor(asOf.getTime() / DAY_MS) * DAY_MS;
  if (last.getTime() > todayStart) return { ok: false, why: 'future' };
  const endsToday = dayAfter > minute;
  const end = endsToday ? minute : dayAfter;
  if (end <= start) return { ok: false, why: 'future' };
  const to = end.toISOString();
  return {
    ok: true,
    range: {
      from: start.toISOString(),
      to,
      requestKey: endsToday ? `statement:${fromDay}:${to}` : `statement:${fromDay}:${toDay}`,
      endsToday,
    },
  };
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
