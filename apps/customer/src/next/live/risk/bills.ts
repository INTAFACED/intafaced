/**
 * Upcoming bills over the next 45 days (Due Line), kept per trading account.
 * Empty by default for every account: never invent bills for a person.
 */
import type { Bill, Live } from '../../plug';
import { keeper, type Scope } from '../kept';
import { formatDec, parseDec } from './margin-math';
import type { ImpactBill } from './draft-impact';

const DAY_MS = 86_400_000;
const MAX_DAYS = 45;
const GROUPED_DEC = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;

/** Parse an exact positive bill amount, allowing unambiguous thousands separators (e.g. "9,000.50") while rejecting junk like "1$2". */
export function parseBillAmount(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const clean = GROUPED_DEC.test(trimmed) ? trimmed.split(',').join('') : trimmed;
  const val = parseDec(clean);
  return val !== null && val > 0n ? val : null;
}

/** Deterministic slug ID derived from name, amount, and due window (zero randomness). */
export function billIdOf(name: string, amount: string, dueKey: number, index: number): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 24);
  return `bill:${slug || 'item'}:${dueKey}:${amount}:${index}`;
}

/**
 * Signed whole days remaining until a bill is due (`dueAt` takes precedence over static `dueDays`).
 * Negative values mean the bill is overdue; `NaN` means the stored due date is unreadable.
 */
export function resolveBillDueDays(bill: Bill, now: number): number {
  if (bill.dueAt !== undefined) {
    return Number.isFinite(bill.dueAt) ? Math.ceil((bill.dueAt - now) / DAY_MS) : Number.NaN;
  }
  return Number.isFinite(bill.dueDays) ? Math.trunc(bill.dueDays) : Number.NaN;
}

/** Clean and validate bills before storing: trims names, parses exact amounts, stamps `dueAt`, and rejects out-of-range/invalid dates. */
export function normalizeBills(list: readonly Bill[], now: number = Date.now()): readonly Bill[] {
  const out: Bill[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < list.length; i += 1) {
    const raw = list[i]!;
    const name = raw.name.trim();
    const amt = parseBillAmount(raw.amount);
    if (!name || amt === null) continue;
    let dueAt: number;
    let dueDays: number;
    if (raw.dueAt !== undefined) {
      if (!Number.isFinite(raw.dueAt)) continue;
      dueAt = Math.trunc(raw.dueAt);
      dueDays = Math.ceil((dueAt - now) / DAY_MS);
    } else {
      if (!Number.isFinite(raw.dueDays)) continue;
      dueDays = Math.trunc(raw.dueDays);
      dueAt = Math.trunc(now + dueDays * DAY_MS);
    }
    if (dueDays > MAX_DAYS) continue;
    const canonicalAmount = formatDec(amt);
    const baseId = raw.id.trim() || billIdOf(name, canonicalAmount, dueAt, i);
    let id = baseId;
    let suffix = 1;
    while (seen.has(id)) {
      id = `${baseId}-${suffix}`;
      suffix += 1;
    }
    seen.add(id);
    out.push({
      id,
      name,
      amount: canonicalAmount,
      dueAt,
      dueDays,
      ...(raw.locked ? { locked: true } : {}),
    });
  }
  return out;
}

/**
 * Convert persisted UI bills into engine `ImpactBill` rows for the next 45 days.
 * Malformed stored bills are passed through so the engine flags them honestly as `unknown` instead of silently returning `safe`.
 */
export function toImpactBills(bills: readonly Bill[], now: number): readonly ImpactBill[] {
  const out: ImpactBill[] = [];
  for (const bill of bills) {
    const dueDays = resolveBillDueDays(bill, now);
    if (!Number.isFinite(dueDays)) {
      out.push({
        id: bill.id,
        name: bill.name,
        amount: 'invalid',
        dueDays: 0,
        ...(bill.locked ? { locked: true } : {}),
      });
      continue;
    }
    if (dueDays > MAX_DAYS) continue;
    const amt = parseBillAmount(bill.amount);
    out.push({
      id: bill.id,
      name: bill.name,
      amount: amt !== null ? formatDec(amt) : bill.amount,
      dueDays,
      ...(bill.locked ? { locked: true } : {}),
    });
  }
  return out;
}

/** Per-account persisted bills store, empty by default. */
export function createBills(scope: Scope): Live<readonly Bill[]> & { set(next: readonly Bill[]): void } {
  const kept = keeper(scope, { visitor: false })<readonly Bill[]>('upcoming-bills', []);
  return {
    read: kept.read,
    watch: kept.watch,
    set(next) {
      kept.set(normalizeBills(next));
    },
  };
}
