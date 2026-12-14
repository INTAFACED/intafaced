import type { Order } from '../../trade-api';
import { add, dec, ratio, str, sub, times } from '../../../../data/decimal';
import { floorToStep, minus, notional, onStep, positive, priceLadder, splitEqual, splitWeighted } from '../rooms/math';
import type { Pending } from '../buy/write-lock';

export type Side = 'buy' | 'sell';

export type CreateBlocker = 'Scheduler unknown' | 'Create off block' | 'Scheduler off block' | 'Market closed block';

export function createBlocker(
  capability: { createEnabled: boolean; jobsEnabled: boolean } | null,
  marketOpen: boolean,
): CreateBlocker | null {
  if (capability === null) return 'Scheduler unknown';
  if (!capability.createEnabled) return 'Create off block';
  if (!capability.jobsEnabled) return 'Scheduler off block';
  return marketOpen ? null : 'Market closed block';
}

export const CREATE_BLOCKER_CODE: Record<CreateBlocker, string | undefined> = {
  'Scheduler unknown': undefined,
  'Create off block': 'trade.algo_disabled',
  'Scheduler off block': 'trade.algo_jobs_disabled',
  'Market closed block': 'trade.market_closed',
};

export function newNonce(): string {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
}
export const algoClientId = (nonce: string): string => `algo-${nonce}`;
const SCALED_TAG = 'scl-';
export const scaledPrefix = (nonce: string): string => `${SCALED_TAG}${nonce}-`;
export const scaledId = (nonce: string, index: number): string => `${scaledPrefix(nonce)}${index}`;
export const matchesPrefix = (clientOrderId: string | null | undefined, prefix: string): boolean =>
  Boolean(clientOrderId) && clientOrderId!.startsWith(prefix);
const ICEBERG_TAG = 'ice-';
export const icebergClientId = (nonce: string): string => `${ICEBERG_TAG}${nonce}`;
export const isScaledId = (clientOrderId: string | null | undefined): boolean => matchesPrefix(clientOrderId, SCALED_TAG);
export function scaledGroupOf(clientOrderId: string | null | undefined): string | null {
  const found = /^(scl-[A-Za-z0-9]+-)\d+$/.exec(clientOrderId ?? '');
  return found ? found[1]! : null;
}

export function ownsNote(room: 'scaled' | 'iceberg' | 'algo' | 'execCancel', pending: Pick<Pending, 'kind' | 'id'>): boolean {
  if (room === 'scaled') return pending.kind === 'place' && pending.id.startsWith(SCALED_TAG);
  if (room === 'iceberg') return pending.kind === 'place' && pending.id.startsWith(ICEBERG_TAG);
  if (room === 'algo') return pending.kind === 'algo';
  return pending.kind === 'cancel';
}

export const MAX_SLICES = 500;
const MIN_DURATION_MS = 1_000;
const MAX_DURATION_MS = 86_400_000;
export const DURATION_PRESETS: ReadonlyArray<{ id: '5m' | '15m' | '1h' | '4h'; ms: number }> = [
  { id: '5m', ms: 300_000 },
  { id: '15m', ms: 900_000 },
  { id: '1h', ms: 3_600_000 },
  { id: '4h', ms: 14_400_000 },
];

export function defaultIntervalMs(durationMs: number): number {
  const wholeSeconds = Math.floor(durationMs / 12 / 1000) * 1000;
  return Math.min(durationMs, Math.max(1000, wholeSeconds));
}

export type PlanProblem =
  | 'total'
  | 'lot'
  | 'duration'
  | 'interval'
  | 'tooManySlices'
  | 'sliceTooSmall'
  | 'sliceBelowMin'
  | 'limit'
  | 'participation'
  | 'chaseDistance';

export function bpsAsPercent(bps: number): string {
  const cents = String(bps % 100)
    .padStart(2, '0')
    .replace(/0+$/, '');
  return cents ? `${Math.floor(bps / 100)}.${cents}` : String(Math.floor(bps / 100));
}

export function chaseDistanceBps(text: string): number | null {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text.trim());
  if (!m) return null;
  const bps = Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'));
  return bps >= 1 && bps <= 10_000 ? bps : null;
}

export interface PlanDraft {
  kind: 'twap' | 'vwap' | 'pov' | 'chase';
  total: string;
  durationMs: number | null;
  intervalMs: number | null;
  lot: string | null;
  tick: string | null;
  minAmount: string | null;
  limit: string;
  last: string | null;
  taker: string | null;
  participationBps: number | null;
  chaseDistance?: string;
  startMs: number;
}

export interface Plan {
  slices: number;
  perSlice: string;
  lastSlice: string;
  endsAt: number;
  estNotional: string | null;
  estFee: string | null;
}

export function planSchedule(draft: PlanDraft): { plan: Plan | null; problems: PlanProblem[] } {
  const problems: PlanProblem[] = [];
  const total = positive(draft.total);
  if (total === null) problems.push('total');
  else if (draft.lot !== null && !onStep(draft.total, draft.lot)) problems.push('lot');
  const { durationMs, intervalMs } = draft;
  if (durationMs === null || durationMs < MIN_DURATION_MS || durationMs > MAX_DURATION_MS) problems.push('duration');
  const chase = draft.kind === 'chase';
  if (!chase && (intervalMs === null || intervalMs < MIN_DURATION_MS || (durationMs !== null && intervalMs > durationMs)))
    problems.push('interval');
  if (chase && chaseDistanceBps(draft.chaseDistance ?? '') === null) problems.push('chaseDistance');
  if (chase && draft.limit.trim() !== '') problems.push('limit');
  else if (draft.limit.trim() !== '') {
    const limit = positive(draft.limit);
    if (limit === null || (draft.tick !== null && !onStep(draft.limit, draft.tick))) problems.push('limit');
  }
  if (draft.kind === 'pov' && (draft.participationBps === null || draft.participationBps < 1 || draft.participationBps > 10_000))
    problems.push('participation');
  if (problems.length > 0 || durationMs === null || (!chase && intervalMs === null)) return { plan: null, problems };

  const slices = chase ? 1 : Math.ceil(durationMs / intervalMs!);
  if (slices > MAX_SLICES) return { plan: null, problems: ['tooManySlices'] };
  const parts = draft.lot === null ? null : splitEqual(draft.total, slices, draft.lot);
  if (parts === null) return { plan: null, problems: ['sliceTooSmall'] };
  if (draft.minAmount !== null && parts.some((p) => dec(p)! < (dec(draft.minAmount) ?? 0n)))
    return { plan: null, problems: ['sliceBelowMin'] };
  const at = draft.limit.trim() !== '' ? draft.limit : draft.last;
  const estNotional = notional(at, draft.total);
  const rate = dec(draft.taker);
  const base = dec(estNotional);
  return {
    problems,
    plan: {
      slices,
      perSlice: parts[0]!,
      lastSlice: parts[parts.length - 1]!,
      endsAt: draft.startMs + durationMs,
      estNotional,
      estFee: rate === null || base === null ? null : str(times(base, rate)),
    },
  };
}

export type IcebergProblem = 'total' | 'display' | 'displayTooBig' | 'lot' | 'price';

export interface IcebergReview {
  problems: IcebergProblem[];
  visible: string | null;
  hidden: string | null;
  refills: string | null;
  hold: string | null;
  referenceMin: string | null;
}

export function reviewIceberg(input: {
  total: string;
  display: string;
  price: string;
  lot: string | null;
  tick: string | null;
}): IcebergReview {
  const problems: IcebergProblem[] = [];
  const total = positive(input.total);
  const display = positive(input.display);
  const price = positive(input.price);
  if (total === null) problems.push('total');
  if (display === null) problems.push('display');
  else if (total !== null && display >= total) problems.push('displayTooBig');
  if (price === null || (input.tick !== null && !onStep(input.price, input.tick))) problems.push('price');
  if (
    input.lot !== null &&
    ((total !== null && !onStep(input.total, input.lot)) || (display !== null && !onStep(input.display, input.lot)))
  )
    problems.push('lot');
  const ok = total !== null && display !== null && display < total;
  return {
    problems,
    visible: ok ? input.display : null,
    hidden: ok ? minus(input.total, input.display) : null,
    refills: ok ? ((total + display - 1n) / display).toString() : null,
    hold: price !== null && total !== null ? notional(input.price, input.total) : null,
    referenceMin: total !== null && input.lot !== null ? floorToStep(str(total / 15n), input.lot) : null,
  };
}

export type Distribution = 'equal' | 'ascending' | 'descending' | 'ratio';
export type LadderProblem = 'total' | 'lot' | 'count' | 'range' | 'samePrices' | 'tooSmall' | 'ratio';

export interface LadderInput {
  side: Side;
  total: string;
  count: number | null;
  start: string;
  end: string;
  distribution: Distribution;
  ratio: number | null;
  tick: string | null;
  lot: string | null;
  minAmount: string | null;
  minCost: string | null;
  taker: string | null;
  maker: string | null;
  freeQuote: string | null;
  freeBase: string | null;
}

export interface LadderRow {
  index: number;
  price: string;
  size: string;
  notional: string;
  cumSize: string;
  cumHold: string;
  belowMin: boolean;
}

export interface Ladder {
  rows: LadderRow[];
  totalSize: string;
  totalNotional: string;
  avgPrice: string | null;
  holdAsset: 'quote' | 'base';
  hold: string;
  feeMaker: string | null;
  feeTaker: string | null;
  residual: string | null;
  freeAfter: string | null;
  short: boolean;
}

export const MIN_ORDERS = 2;
export const MAX_ORDERS = 100;

function weightsOf(input: LadderInput, count: number): number[] | null {
  if (input.distribution === 'equal') return null;
  const up = Array.from({ length: count }, (_, i) => i + 1);
  if (input.distribution === 'ascending') return up;
  if (input.distribution === 'descending') return up.reverse();
  const r = input.ratio ?? 0;
  return Array.from({ length: count }, (_, i) => count - 1 + (r - 1) * i);
}

export function buildLadder(input: LadderInput): { ladder: Ladder | null; problems: LadderProblem[] } {
  const problems: LadderProblem[] = [];
  const total = positive(input.total);
  if (total === null) problems.push('total');
  else if (input.lot !== null && !onStep(input.total, input.lot)) problems.push('lot');
  const count = input.count;
  if (count === null || count < MIN_ORDERS || count > MAX_ORDERS) problems.push('count');
  if (positive(input.start) === null || positive(input.end) === null) problems.push('range');
  if (input.distribution === 'ratio' && (input.ratio === null || input.ratio < 1 || input.ratio > 100)) problems.push('ratio');
  if (problems.length > 0 || count === null || input.lot === null || input.tick === null) return { ladder: null, problems };

  const prices = priceLadder(input.start, input.end, count, input.tick);
  if (prices === null) return { ladder: null, problems: ['range'] };
  if (new Set(prices).size < prices.length) return { ladder: null, problems: ['samePrices'] };
  const weights = weightsOf(input, count);
  const sizes = weights === null ? splitEqual(input.total, count, input.lot) : splitWeighted(input.total, weights, input.lot);
  if (sizes === null) return { ladder: null, problems: ['tooSmall'] };

  const min = dec(input.minAmount);
  const minCost = dec(input.minCost);
  let cumSize = 0n;
  let cumNotional = 0n;
  const rows: LadderRow[] = prices.map((price, i) => {
    const size = dec(sizes[i])!;
    const value = times(dec(price)!, size);
    cumSize = add(cumSize, size);
    cumNotional = add(cumNotional, value);
    return {
      index: i + 1,
      price,
      size: sizes[i]!,
      notional: str(value),
      cumSize: str(cumSize),
      cumHold: str(input.side === 'buy' ? cumNotional : cumSize),
      belowMin: (min !== null && size < min) || (minCost !== null && value < minCost),
    };
  });

  const maker = dec(input.maker);
  const taker = dec(input.taker);
  const holdAsset = input.side === 'buy' ? 'quote' : 'base';
  const hold = input.side === 'buy' ? cumNotional : cumSize;
  const free = dec(holdAsset === 'quote' ? input.freeQuote : input.freeBase);
  const lastShare =
    weights === null ? total! / BigInt(count) : (total! * BigInt(weights[count - 1]!)) / BigInt(weights.reduce((a, b) => a + b, 0));
  const lot = dec(input.lot)!;
  return {
    problems,
    ladder: {
      rows,
      totalSize: str(cumSize),
      totalNotional: str(cumNotional),
      avgPrice: (() => {
        const r = ratio(cumNotional, cumSize);
        return r === null ? null : str(r);
      })(),
      holdAsset,
      hold: str(hold),
      feeMaker: maker === null ? null : str(times(cumNotional, maker)),
      feeTaker: taker === null ? null : str(times(cumNotional, taker)),
      residual: str(sub(dec(sizes[count - 1])!, (lastShare / lot) * lot)),
      freeAfter: free === null ? null : str(sub(free, hold)),
      short: free !== null && free < hold,
    },
  };
}

export interface BatchSummary {
  placed: number;
  refused: number;
  unknown: number;
}

export interface GroupOrder {
  index: number;
  clientOrderId: string;
  order: Order | null;
}

export function findGroup(nonce: string, count: number, lists: ReadonlyArray<readonly Order[]>): GroupOrder[] {
  const all = lists.flat();
  return Array.from({ length: count }, (_, i) => {
    const clientOrderId = scaledId(nonce, i + 1);
    return { index: i + 1, clientOrderId, order: all.find((o) => o.clientOrderId === clientOrderId) ?? null };
  });
}

export const isLive = (order: Order): boolean => order.status === 'open' || order.recoveryRequired;

export function wholeNumber(text: string): number | null {
  return /^\d{1,7}$/.test(text.trim()) ? parseInt(text.trim(), 10) : null;
}

export const MAX_SEED = 4_294_967_295;

export function parseSeed(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,10}$/.test(trimmed)) return null;
  const seed = Number(trimmed);
  return seed <= MAX_SEED ? seed : null;
}

export function triggerProblem(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed === '') return false;
  const value = dec(trimmed);
  return value === null || value <= 0n;
}
