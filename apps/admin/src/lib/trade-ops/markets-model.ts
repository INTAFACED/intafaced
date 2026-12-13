import type { AdminOrderRow, LifecycleRow, LifecycleState, MarketRecordStatus, MarketRow } from './reads';
import type { FeeCell } from './fees-model';
import type { Outcome } from './outcome';

type StatusGroup = 'open' | 'restricted' | 'halted' | 'ended' | 'not_live' | 'unknown';

export interface LifecycleLook {
  readonly word: string;
  readonly group: StatusGroup;
  readonly tone: 'neutral' | 'warn' | 'error' | 'lime';
  readonly glyph: string;
}

const LOOKS: Record<LifecycleState, LifecycleLook> = {
  DRAFT: { word: 'Draft', group: 'not_live', tone: 'neutral', glyph: '○' },
  REVIEW: { word: 'In review', group: 'not_live', tone: 'neutral', glyph: '○' },
  APPROVED: { word: 'Approved', group: 'not_live', tone: 'neutral', glyph: '○' },
  PRELAUNCH: { word: 'Pre-launch', group: 'not_live', tone: 'neutral', glyph: '○' },
  AUCTION: { word: 'Auction', group: 'restricted', tone: 'warn', glyph: '◐' },
  OPEN: { word: 'Open', group: 'open', tone: 'neutral', glyph: '●' },
  POST_ONLY: { word: 'Post-only', group: 'restricted', tone: 'warn', glyph: '◐' },
  LIMIT_ONLY: { word: 'Limit-only', group: 'restricted', tone: 'warn', glyph: '◐' },
  CANCEL_ONLY: { word: 'Cancel-only', group: 'restricted', tone: 'warn', glyph: '◐' },
  REDUCE_ONLY: { word: 'Reduce-only', group: 'restricted', tone: 'warn', glyph: '◐' },
  HALTED: { word: 'Halted', group: 'halted', tone: 'error', glyph: '■' },
  EXPIRING: { word: 'Expiring', group: 'restricted', tone: 'warn', glyph: '◐' },
  EXPIRED: { word: 'Expired', group: 'ended', tone: 'neutral', glyph: '✕' },
  SETTLING: { word: 'Settling', group: 'ended', tone: 'warn', glyph: '✕' },
  SETTLED: { word: 'Settled', group: 'ended', tone: 'neutral', glyph: '✕' },
  DELISTING: { word: 'Delisting', group: 'ended', tone: 'warn', glyph: '✕' },
  REFUSED: { word: 'Refused', group: 'ended', tone: 'error', glyph: '✕' },
  ARCHIVED: { word: 'Archived', group: 'ended', tone: 'neutral', glyph: '✕' },
};

const UNKNOWN_LOOK: LifecycleLook = { word: 'Unknown', group: 'unknown', tone: 'neutral', glyph: '?' };

export function lifecycleLook(state: LifecycleState | null): LifecycleLook {
  return state ? LOOKS[state] : UNKNOWN_LOOK;
}

export function recordStatusLook(status: MarketRecordStatus): { word: string; tone: 'neutral' | 'warn' | 'error' | 'lime'; glyph: string } {
  switch (status) {
    case 'active':
      return { word: 'Active', tone: 'neutral', glyph: '●' };
    case 'pending':
      return { word: 'Pending', tone: 'neutral', glyph: '○' };
    case 'halted':
      return { word: 'Halted', tone: 'error', glyph: '■' };
    case 'delisted':
      return { word: 'Delisted', tone: 'neutral', glyph: '✕' };
  }
}

export interface OrderTally {
  readonly open: number;
  readonly seeded: number;
  readonly held: number;
}

export interface MarketRowView {
  readonly market: MarketRow;
  readonly lifecycle: Outcome<LifecycleRow> | null;
  readonly orders: OrderTally | null;
  readonly fee: FeeCell;
  readonly seededShare?: number | null;
}

const ZERO_TALLY: OrderTally = { open: 0, seeded: 0, held: 0 };

export function tallyOrders(orders: readonly AdminOrderRow[]): Map<string, OrderTally> {
  const out = new Map<string, OrderTally>();
  for (const o of orders) {
    if (o.status !== 'open') continue;
    const t = out.get(o.symbol) ?? ZERO_TALLY;
    out.set(o.symbol, { open: t.open + 1, seeded: t.seeded + (o.seeded ? 1 : 0), held: t.held + (o.held ? 1 : 0) });
  }
  return out;
}

export function sumTallies(orders: readonly AdminOrderRow[]): OrderTally {
  let t = ZERO_TALLY;
  for (const o of orders)
    if (o.status === 'open') t = { open: t.open + 1, seeded: t.seeded + (o.seeded ? 1 : 0), held: t.held + (o.held ? 1 : 0) };
  return t;
}

export function seededPercent(t: OrderTally | null): number | null {
  if (!t || t.open === 0) return null;
  return Math.round((t.seeded * 100) / t.open);
}

const SCALE_DIGITS = 18;

function scaledQty(v: string): bigint | null {
  const m = /^(\d+)(?:\.(\d{1,18}))?$/.exec(v.trim());
  if (!m) return null;
  return BigInt(m[1]!) * 10n ** BigInt(SCALE_DIGITS) + BigInt((m[2] ?? '').padEnd(SCALE_DIGITS, '0'));
}

export function seededQtyShares(orders: readonly AdminOrderRow[]): Map<string, number | null> {
  const sums = new Map<string, { open: bigint; seeded: bigint } | null>();
  for (const o of orders) {
    if (o.status !== 'open') continue;
    const prior = sums.has(o.symbol) ? sums.get(o.symbol)! : { open: 0n, seeded: 0n };
    const qty = scaledQty(o.remaining);
    sums.set(o.symbol, prior === null || qty === null ? null : { open: prior.open + qty, seeded: prior.seeded + (o.seeded ? qty : 0n) });
  }
  const out = new Map<string, number | null>();
  for (const [symbol, s] of sums) out.set(symbol, s === null || s.open === 0n ? null : Number((s.seeded * 100n) / s.open));
  return out;
}

export function lifecycleOf(view: MarketRowView): LifecycleRow | null {
  return view.lifecycle?.kind === 'ok' ? view.lifecycle.data : null;
}

function viewLook(view: MarketRowView): LifecycleLook {
  return lifecycleLook(lifecycleOf(view)?.state ?? null);
}

export interface MarketFilter {
  readonly status: 'all' | MarketRecordStatus;
  readonly kind: 'all' | MarketRow['kind'];
  readonly search: string;
}

export const NO_FILTER: MarketFilter = { status: 'all', kind: 'all', search: '' };

export function filterMarkets(rows: readonly MarketRowView[], f: MarketFilter): MarketRowView[] {
  const q = f.search.trim().toLowerCase();
  return rows.filter(
    (r) =>
      (f.status === 'all' || r.market.status === f.status) &&
      (f.kind === 'all' || r.market.kind === f.kind) &&
      (q === '' || r.market.symbol.toLowerCase().includes(q)),
  );
}

export interface MarketCounts {
  readonly total: number;
  readonly byGroup: Readonly<Record<StatusGroup, number>>;
  readonly byRecord: Readonly<Record<MarketRecordStatus, number>>;
  readonly lifecycleRead: number;
  readonly lifecycleProblems: readonly string[];
}

export function countMarkets(rows: readonly MarketRowView[]): MarketCounts {
  const byGroup: Record<StatusGroup, number> = { open: 0, restricted: 0, halted: 0, ended: 0, not_live: 0, unknown: 0 };
  const byRecord: Record<MarketRecordStatus, number> = { pending: 0, active: 0, halted: 0, delisted: 0 };
  const problems = new Set<string>();
  let read = 0;
  for (const r of rows) {
    byRecord[r.market.status] += 1;
    byGroup[viewLook(r).group] += 1;
    if (r.lifecycle?.kind === 'ok') read += 1;
    else if (r.lifecycle?.kind === 'refused') problems.add(r.lifecycle.code);
    else if (r.lifecycle?.kind === 'unknown') problems.add('no answer');
    else problems.add('not read (limit)');
  }
  return { total: rows.length, byGroup, byRecord, lifecycleRead: read, lifecycleProblems: [...problems] };
}

export function oldestAsOf(times: readonly (string | null | undefined)[]): string | null {
  let best: { ms: number; iso: string } | null = null;
  for (const t of times) {
    if (!t) continue;
    const ms = Date.parse(t);
    if (Number.isNaN(ms)) continue;
    if (best === null || ms < best.ms) best = { ms, iso: t };
  }
  return best?.iso ?? null;
}

export function clockUtc(iso: string | null | undefined): string {
  return iso && iso.length >= 19 ? `${iso.slice(11, 19)} UTC` : '—';
}
