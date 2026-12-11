import { formatAmount, type Amount } from '@intafaced/ledger-client';
import type { AlgoApiState } from '@intafaced/contracts/trade-call-schemas';
import type { AlgoSchedulerView } from './scheduler-heartbeat.js';
import { algoStopReason } from './stop-reason.js';
import { awaitingTrigger, type AlgoProgressView, type AlgoStatus, type TwapParent } from './types.js';

export const SCHEDULER_FLAG_OFF: AlgoSchedulerView = { running: false, reason: 'jobs_disabled' };

export function nextSliceAtIso(status: AlgoStatus, nextDueAt: Date | null): string | null {
  if (status !== 'active' || nextDueAt == null) return null;
  return nextDueAt.toISOString();
}

export function presentScheduleHonesty(
  parent: {
    readonly status: AlgoStatus;
    readonly nextDueAt: Date;
    readonly triggerPrice?: Amount | null;
    readonly triggeredAt?: Date | null;
  },
  scheduler: AlgoSchedulerView,
): { nextSliceAt: string | null; scheduler: AlgoSchedulerView } {
  if (awaitingTrigger({ triggerPrice: parent.triggerPrice ?? null, triggeredAt: parent.triggeredAt ?? null }))
    return { nextSliceAt: null, scheduler };
  return { nextSliceAt: nextSliceAtIso(parent.status, parent.nextDueAt), scheduler };
}

export function presentAlgoProgress(
  parent: TwapParent,
  filledFromChildren: Amount,
  scheduler: AlgoSchedulerView = SCHEDULER_FLAG_OFF,
): AlgoProgressView {
  const view: AlgoProgressView = {
    parentId: parent.id,
    status: parent.status,
    haltReason: parent.haltReason,
    stopReason: algoStopReason(parent),
    childrenEmitted: parent.children.length,
    missesRecorded: parent.misses.length,
    slicesPlanned: parent.slicesPlanned,
    nextSliceIndex: parent.nextSliceIndex,
    filledQty: formatAmount(filledFromChildren),
    totalQty: formatAmount(parent.totalQty),
    ...presentScheduleHonesty(parent, scheduler),
  };
  assertProgressHasNoInventedFills(view, filledFromChildren);
  return view;
}

export const FORBIDDEN_PARENT_MONEY_KEYS = [
  'filledQty',
  'avgPrice',
  'averagePrice',
  'holdAmount',
  'holdAsset',
  'pnl',
  'realizedPnl',
  'progressPct',
  'progressPercent',
  'balance',
  'notional',
] as const;

export function assertParentHasNoMoneyFields(parent: TwapParent): void {
  const keys = Object.keys(parent);
  for (const bad of FORBIDDEN_PARENT_MONEY_KEYS) {
    if (keys.includes(bad)) {
      throw new Error(`algo parent must not carry money field "${bad}"`);
    }
  }
}

export interface AlgoChildView {
  readonly orderId: string;
  readonly sliceIndex: number;
  readonly time: string;
  readonly qty: string;
  readonly basisQty: string | null;
  readonly price: string | null;
}

export interface AlgoMissView {
  readonly sliceIndex: number;
  readonly time: string;
  readonly code: string;
}

export function presentAlgoDesk(
  parent: TwapParent,
  filledQty: string,
): {
  children: AlgoChildView[];
  misses: AlgoMissView[];
  filledQty: string;
} {
  if (filledQty.trim() === '') {
    throw new Error('algo get filledQty is blank — refuse to invent one from childrenEmitted');
  }
  return {
    children: parent.children.map((child) => ({
      orderId: child.orderId,
      sliceIndex: child.sliceIndex,
      time: child.placedAt.toISOString(),
      qty: formatAmount(child.qty),
      basisQty: child.basisQty == null ? null : formatAmount(child.basisQty),
      price: child.price == null ? null : formatAmount(child.price),
    })),
    misses: parent.misses.map((miss) => ({
      sliceIndex: miss.sliceIndex,
      time: miss.at.toISOString(),
      code: miss.code,
    })),
    filledQty,
  };
}

function assertProgressHasNoInventedFills(view: AlgoProgressView, filledFromChildren: Amount): void {
  if (filledFromChildren === 0n && view.filledQty !== '0' && view.filledQty !== '0.0') {
    throw new Error(`algo progress invented filledQty=${view.filledQty} with zero child fills`);
  }
  if (view.childrenEmitted > 0 && filledFromChildren === 0n && view.filledQty !== '0' && view.filledQty !== '0.0') {
    throw new Error('algo progress must not treat childrenEmitted as fills');
  }
}

function presentChase(parent: TwapParent): {
  chaseMaxDistanceBps: number | null;
  chaseStartPrice: string | null;
  chasePrice: string | null;
  chaseReprices: number | null;
} {
  if (parent.kind !== 'chase') return { chaseMaxDistanceBps: null, chaseStartPrice: null, chasePrice: null, chaseReprices: null };
  const last = parent.children.length > 0 ? parent.children[parent.children.length - 1] : undefined;
  return {
    chaseMaxDistanceBps: parent.chaseMaxDistanceBps ?? null,
    chaseStartPrice: parent.chaseStartPrice == null ? null : formatAmount(parent.chaseStartPrice),
    chasePrice: last?.price == null ? null : formatAmount(last.price),
    chaseReprices: parent.children.filter((c, i) => i > 0 && c.price != null && c.price !== parent.children[i - 1]!.price).length,
  };
}

export function presentAlgo(parent: TwapParent) {
  return {
    id: parent.id,
    symbol: parent.symbol,
    side: parent.side,
    kind: parent.kind,
    totalQty: formatAmount(parent.totalQty),
    durationMs: parent.durationMs,
    sliceIntervalMs: parent.sliceIntervalMs,
    limitPrice: parent.limitPrice === null ? null : formatAmount(parent.limitPrice),
    status: parent.status,
    slicesPlanned: parent.slicesPlanned,
    nextSliceIndex: parent.nextSliceIndex,
    childrenEmitted: parent.children.length,
    missesRecorded: parent.misses.length,
    haltReason: parent.haltReason,
    stopReason: algoStopReason(parent),
    participationBps: parent.participationBps,
    povBasis: parent.povBasis ?? null,
    createdAt: parent.createdAt.toISOString(),
    startedAt: parent.startedAt.toISOString(),
    nextDueAt: parent.nextDueAt.toISOString(),
    projectedEndsAt: parent.projectedEndsAt.toISOString(),
    scheduleStretchReason: parent.scheduleStretchReason,
    randomSeed: parent.randomSeed ?? null,
    triggerPrice: parent.triggerPrice == null ? null : formatAmount(parent.triggerPrice),
    triggeredAt: parent.triggeredAt ? parent.triggeredAt.toISOString() : null,
    awaitingTrigger: awaitingTrigger(parent),
    ...presentChase(parent),
  };
}

export function algoApiState(status: TwapParent['status'], filledQty: Amount, totalQty: Amount): AlgoApiState {
  switch (status) {
    case 'active':
    case 'paused':
      return 'live';
    case 'cancelled':
      return 'canceled';
    case 'halted':
      return 'order_failed';
    case 'completed':
      return filledQty >= totalQty ? 'effective' : filledQty > 0n ? 'partially_effective' : 'order_failed';
  }
}
