import { formatAmount, parseAmount } from '../../../../shared/money';
import type { PayStatementLine as StatementLine, PayStatementPage as StatementPage } from '@intafaced/contracts/pay-portal-reads';
import type {
  Approval,
  AssetAmount,
  CapKind,
  ControlProfile,
  Freshness,
  MemberRole,
  PricingRule,
  Settlement,
  Usage,
  UsageRow,
} from '../schemas';
import { capKinds } from '../schemas';
import { shortId, type PayoutState, type DecisionBlock, usagePct } from '../model';
import { PAYOUT_RETRY_ENABLED } from './payout-retry';

export function amountFor(list: readonly AssetAmount[], assetCode: string): string | null {
  return list.find((entry) => entry.assetCode === assetCode)?.amount ?? null;
}

export function statementTies(s: Pick<Settlement, 'gross' | 'fees' | 'net'>): boolean {
  return parseAmount(s.gross) - parseAmount(s.fees) === parseAmount(s.net);
}

export function latestApproval(approvals: readonly Approval[], settlementId: string): Approval | null {
  return (
    approvals.filter((a) => a.settlementId === settlementId).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] ?? null
  );
}

export function payoutState(
  settlement: Pick<Settlement, 'status'>,
  approval: Pick<Approval, 'status'> | null,
  approvalsKnown = true,
): PayoutState {
  if (settlement.status === 'paid_out') return 'paid_out';
  if (settlement.status === 'failed') return 'failed';
  if (settlement.status === 'pending') return 'not_ready';
  if (!approvalsKnown) return 'unknown';
  if (approval?.status === 'pending') return 'awaiting_approval';
  if (approval?.status === 'approved' || approval?.status === 'consumed') return 'approved';
  if (approval?.status === 'rejected') return 'rejected';
  return 'ready';
}

export type PayoutRow = {
  settlementId: string;
  window: string;
  assetId: string;
  amount: string;
  state: PayoutState;
  approval: Approval | null;
  payoutMethod: string | null;
  payoutRef: string | null;
};

export type RoleLike = MemberRole | null;

export const roleMayDecide = (role: RoleLike) => role === null || role === 'owner' || role === 'admin' || role === 'finance';

export const isCheckedPending = (a: Pick<Approval, 'status' | 'checkerUserId'>) => a.status === 'pending' && a.checkerUserId !== null;

export function decisionBlock(
  a: Pick<Approval, 'status' | 'makerUserId' | 'checkerUserId' | 'expiresAt'>,
  me: string | null,
  role: RoleLike,
  now: number,
): DecisionBlock {
  if (a.status !== 'pending') return 'status';
  if (isCheckedPending(a)) return 'checked';
  if (Date.parse(a.expiresAt) <= now) return 'expired';
  if (me !== null && a.makerUserId === me) return 'own';
  if (!roleMayDecide(role)) return 'role';
  return null;
}

export function decisionLanded(decision: 'approve' | 'reject', status: Approval['status']): boolean {
  return decision === 'approve' ? status === 'approved' || status === 'pending' || status === 'consumed' : status === 'rejected';
}

export function actorName(id: string, names: ReadonlyMap<string, string>): string {
  return names.get(id) ?? shortId(id);
}

export const minReasonOk = (reason: string) => reason.trim().length >= 3 && reason.trim().length <= 500;

export type LimitRow = {
  kind: CapKind;
  configured: boolean;
  assetCode: string | null;
  limit: string | null;
  used: string | null;
  remaining: string | null;
  resetsAt: string | null;
  pct: number | null;
};

export function limitRows(usage: Pick<Usage, 'rows'> | null, profile: Pick<ControlProfile, 'caps'> | null): LimitRow[] {
  const rows: LimitRow[] = [];
  for (const kind of capKinds) {
    const fromUsage: readonly UsageRow[] = usage?.rows.filter((r) => r.kind === kind) ?? [];
    if (fromUsage.length > 0) {
      for (const r of fromUsage)
        rows.push({
          kind,
          configured: true,
          assetCode: r.assetCode,
          limit: r.limit,
          used: r.used,
          remaining: r.remaining,
          resetsAt: r.resetsAt,
          pct: r.used === null ? null : usagePct(r.used, r.limit),
        });
      continue;
    }
    const caps = profile?.caps?.filter((c) => c.kind === kind) ?? [];
    if (caps.length > 0) {
      for (const c of caps)
        rows.push({
          kind,
          configured: true,
          assetCode: 'assetCode' in c ? c.assetCode : null,
          limit: String(c.limit),
          used: null,
          remaining: null,
          resetsAt: null,
          pct: null,
        });
      continue;
    }
    rows.push({ kind, configured: false, assetCode: null, limit: null, used: null, remaining: null, resetsAt: null, pct: null });
  }
  return rows;
}

export function closestToLimit(rows: readonly LimitRow[]): LimitRow | null {
  return rows.filter((r) => r.pct !== null).sort((a, b) => b.pct! - a.pct!)[0] ?? null;
}

export function freshnessAt(asOf: string, now: number): Freshness {
  const at = Date.parse(asOf);
  return Number.isFinite(at) ? { asOf, lagSeconds: Math.max(0, Math.round((now - at) / 1000)) } : { asOf: null, lagSeconds: null };
}

export const bpsPercent = (bps: number): string => `${Math.floor(bps / 100)}.${String(bps % 100).padStart(2, '0')}%`;

export const isCalcAmount = (value: string) => /^\d+(\.\d{1,18})?$/.test(value.trim()) && /[1-9]/.test(value);

export function pricingAssets(rules: readonly PricingRule[] | null): string[] {
  return rules ? [...new Set(rules.map((r) => r.assetCode))].sort() : [];
}

export const hasHiddenDigits = (value: string, places: number): boolean => /[1-9]/.test((value.split('.')[1] ?? '').slice(places));

export function refundableAmount(captured: string, refunded: string): string {
  const left = parseAmount(captured) - parseAmount(refunded);
  return formatAmount(left > 0n ? left : 0n);
}

export type RailWords = 'crypto' | 'bank' | 'other';
export function destinationKindOfRail(railId: string): 'crypto' | 'bank' {
  return railId === 'crypto-native' ? 'crypto' : 'bank';
}

export type PayoutLike = { id: string; status: 'pending' | 'posted' | 'paid_out' | 'failed' };

export function approvalsBySettlement(approvals: readonly Approval[]): Map<string, Approval> {
  const by = new Map<string, Approval>();
  for (const a of [...approvals].sort((x, y) => Date.parse(x.createdAt) - Date.parse(y.createdAt))) by.set(a.settlementId, a);
  return by;
}

export function splitPayable<S extends { id: string; status: string }>(
  items: readonly S[],
  waiting: ReadonlyMap<string, Pick<Approval, 'status'>> | null,
): { payable: S[]; waitingN: number } {
  const startable = items.filter((s) => s.status === 'posted' || (PAYOUT_RETRY_ENABLED && s.status === 'failed'));
  const payable = startable.filter((s) => waiting?.get(s.id)?.status !== 'pending');
  return { payable, waitingN: startable.length - payable.length };
}

export function payoutRowState(item: PayoutLike, approvals: ReadonlyMap<string, Approval> | null): PayoutState {
  return payoutState({ status: item.status }, approvals?.get(item.id) ?? null, approvals !== null);
}

export type PayoutTally = Record<PayoutState, number>;
export function tallyPayouts(items: readonly PayoutLike[], approvals: ReadonlyMap<string, Approval> | null): PayoutTally {
  const tally: PayoutTally = {
    not_ready: 0,
    unknown: 0,
    ready: 0,
    awaiting_approval: 0,
    approved: 0,
    rejected: 0,
    paid_out: 0,
    failed: 0,
  };
  for (const item of items) tally[payoutRowState(item, approvals)] += 1;
  return tally;
}

export const isApprovedToSend = (approval: Pick<Approval, 'status'> | null | undefined): boolean => approval?.status === 'approved';

export function defaultDestination<D extends { defaultFlag?: string }>(list: readonly D[] | null): D | null {
  return list?.find((d) => d.defaultFlag === 'default') ?? null;
}

export function destinationOfApproval<D extends { railId: string; destinationMasked: string }>(
  list: readonly D[] | null,
  approval: Partial<Pick<Approval, 'railId' | 'destinationMasked'>> | null,
): D | null {
  if (!list || !approval?.railId || !approval.destinationMasked) return null;
  return list.find((d) => d.railId === approval.railId && d.destinationMasked === approval.destinationMasked) ?? null;
}

export const ageOf = (a: Pick<Approval, 'createdAt'>, now: number) => Math.max(0, now - Date.parse(a.createdAt));
export const expiresToday = (a: Pick<Approval, 'status' | 'expiresAt'>, now: number) => {
  const left = Date.parse(a.expiresAt) - now;
  return a.status === 'pending' && left > 0 && left <= 86_400_000;
};
export const waitingFrom = (a: Pick<Approval, 'status' | 'checkerUserId'>): 'team' | 'intafaced' | null =>
  a.status !== 'pending' ? null : a.checkerUserId !== null ? 'intafaced' : 'team';

export type RunningView = { shown: true } | { shown: false; reason: 'no_opening' | 'order_ambiguous' | 'none' | 'unavailable' };
export function runningView(
  lines: readonly (Pick<StatementLine, 'runningOrder' | 'runningReason' | 'runningClearing' | 'runningProceeds'> &
    Partial<Pick<StatementLine, 'account'>>)[],
): RunningView {
  if (lines.length === 0) return { shown: false, reason: 'none' };
  const bad = lines.find((l) => l.runningOrder !== 'clear' || l.runningReason);
  if (bad) return { shown: false, reason: bad.runningReason === 'no_opening' ? 'no_opening' : 'order_ambiguous' };
  const counted = lines.filter((l) => l.account === undefined || l.account === 'clearing' || l.account === 'proceeds');
  if (counted.length === 0) return { shown: false, reason: 'unavailable' };
  return counted.every((l) => l.runningClearing != null || l.runningProceeds != null)
    ? { shown: true }
    : { shown: false, reason: 'unavailable' };
}

export const lineSign = (l: Pick<StatementLine, 'direction' | 'account'> & { kind?: string }): 1 | -1 | 0 =>
  l.account === 'houseFees' && l.kind === 'fee'
    ? -1
    : l.account !== 'clearing' && l.account !== 'proceeds'
      ? 0
      : l.direction === 'debit'
        ? 1
        : -1;

export type TieView = 'matches' | 'differs' | 'unknown';
export function tieView(tie: StatementPage['tieOut'] | undefined, assetId: string): TieView {
  const rows = tie?.accounts.filter((a) => !assetId || a.assetId === assetId) ?? [];
  if (rows.length === 0) return 'unknown';
  const flags = rows.flatMap((a) => [a.clearing.matches, a.proceeds.matches]);
  if (flags.includes(false)) return 'differs';
  return flags.every((f) => f === true) ? 'matches' : 'unknown';
}

export function defaultStatementRange(now: number): { from: string; to: string } {
  const day = 86_400_000;
  const start = Math.floor(now / day) * day;
  return { from: new Date(start - 29 * day).toISOString(), to: new Date(start + day).toISOString() };
}
export const STATEMENT_MAX_DAYS = 92;
export const statementRangeTooWide = (r: { from?: string; to?: string }) =>
  r.from && r.to ? Date.parse(r.to) - Date.parse(r.from) > STATEMENT_MAX_DAYS * 86_400_000 : false;

export function refundRate(refunded: string, captured: string): string | null {
  const cap = parseAmount(captured);
  if (cap <= 0n) return null;
  const hundredths = (parseAmount(refunded) * 10_000n + cap / 2n) / cap;
  return `${hundredths / 100n}.${String(hundredths % 100n).padStart(2, '0')}%`;
}

export type PayoutBlock = 'nothing' | 'paused' | 'kyb' | 'noDestination' | 'overCap' | null;
export function payoutBlock(input: {
  settlement: { net: string; assetId: string } | null;
  paused: boolean;
  kybApproved: boolean | null;
  destinationCount: number | null;
  remaining: string | null;
}): PayoutBlock {
  if (!input.settlement) return 'nothing';
  if (input.paused) return 'paused';
  if (input.kybApproved === false) return 'kyb';
  if (input.destinationCount === 0) return 'noDestination';
  if (input.remaining !== null && parseAmount(input.settlement.net) > parseAmount(input.remaining)) return 'overCap';
  return null;
}

export function overRemaining(amount: string, remaining: string): boolean {
  return parseAmount(amount) > parseAmount(remaining);
}

export function payoutHeadroom(usage: Pick<Usage, 'rows'> | null, assetId: string): { limit: string; remaining: string | null } | null {
  const row = usage?.rows.find((r) => r.kind === 'daily_payout' && r.assetCode === assetId);
  return row ? { limit: row.limit, remaining: row.remaining } : null;
}

export type TrailEvent = {
  key: string;
  at: string | null;
  kind: string;
  who?: string;
  destination?: string | null;
  failure?: string | null;
  terminal?: boolean;
};

export function orderTrail(events: readonly TrailEvent[], finalState: 'paid_out' | 'failed' | 'other'): TrailEvent[] {
  const indexed = events.map((e, i) => ({ e, i }));
  indexed.sort((a, b) => {
    const ta = a.e.at ? Date.parse(a.e.at) : null;
    const tb = b.e.at ? Date.parse(b.e.at) : null;
    if (ta !== null && tb !== null && ta !== tb) return ta - tb;
    return a.i - b.i;
  });
  const out = indexed.map((x) => x.e);
  if (finalState === 'other') return out;
  const finals = out.filter((e) => e.terminal);
  const rest = out.filter((e) => !e.terminal);
  return [...rest, ...finals];
}
