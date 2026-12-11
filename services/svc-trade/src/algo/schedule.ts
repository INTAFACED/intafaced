import type { Amount } from '@intafaced/ledger-client';
import { TradeError } from '../spot/types.js';
import { MAX_ALGO_SEED } from '@intafaced/contracts/trade-call-schemas';

export interface TwapSlicePlan {
  readonly slices: readonly Amount[];
  readonly plannedQty: Amount;
  readonly droppedQty: Amount;
}

export function planTwapSlices(input: {
  totalQty: Amount;
  durationMs: number;
  sliceIntervalMs: number;
  lotSize: Amount;
  randomSeed?: number | null;
}): TwapSlicePlan {
  if (input.totalQty <= 0n) {
    throw new TradeError('TWAP total quantity must be strictly positive', 'trade.algo_invalid_qty');
  }
  if (!Number.isFinite(input.durationMs) || input.durationMs <= 0) {
    throw new TradeError('TWAP durationMs must be > 0', 'trade.algo_invalid_schedule');
  }
  if (!Number.isFinite(input.sliceIntervalMs) || input.sliceIntervalMs <= 0) {
    throw new TradeError('TWAP sliceIntervalMs must be > 0', 'trade.algo_invalid_schedule');
  }
  if (input.sliceIntervalMs > input.durationMs) {
    throw new TradeError('TWAP sliceIntervalMs must not exceed durationMs', 'trade.algo_invalid_schedule');
  }
  if (input.lotSize <= 0n) {
    throw new TradeError('lot size must be positive', 'trade.algo_invalid_qty');
  }

  const n = Math.max(1, Math.floor(input.durationMs / input.sliceIntervalMs));
  if (input.randomSeed != null) return planRandomSlices(input.totalQty, n, input.lotSize, input.randomSeed);
  const base = input.totalQty / BigInt(n);
  const rem = input.totalQty % BigInt(n);

  const raw: Amount[] = [];
  for (let i = 0; i < n; i++) {
    raw.push(i === n - 1 ? base + rem : base);
  }

  const slices: Amount[] = [];
  let planned = 0n;
  for (const q of raw) {
    const snapped = q - (q % input.lotSize);
    if (snapped > 0n) {
      slices.push(snapped);
      planned += snapped;
    }
  }

  if (slices.length === 0) {
    throw new TradeError(`TWAP total ${input.totalQty} is below one lot (${input.lotSize}) after schedule split`, 'trade.algo_invalid_qty');
  }

  return { slices, plannedQty: planned, droppedQty: input.totalQty - planned };
}

function planRandomSlices(totalQty: Amount, n: number, lotSize: Amount, seed: number): TwapSlicePlan {
  if (!Number.isInteger(seed) || seed < 0 || seed > MAX_ALGO_SEED) {
    throw new TradeError(`TWAP seed must be an integer 0..${MAX_ALGO_SEED}`, 'trade.algo_invalid_schedule');
  }
  const lots = totalQty / lotSize;
  if (lots < BigInt(n)) {
    throw new TradeError(
      `TWAP total ${totalQty} is fewer than one lot (${lotSize}) per slice, so sizes cannot be random across ${n} slices`,
      'trade.algo_invalid_qty',
    );
  }
  const next = mulberry32(seed);
  const weights = Array.from({ length: n }, () => 500n + BigInt(next() % 1001));
  const weightSum = weights.reduce((a, w) => a + w, 0n);
  const spare = lots - BigInt(n);
  const share = weights.map((w) => (spare * w) / weightSum);
  let left = spare - share.reduce((a, q) => a + q, 0n);
  const order = weights
    .map((w, i) => ({ i, rem: (spare * w) % weightSum }))
    .sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1));
  for (const { i } of order) {
    if (left === 0n) break;
    share[i] = share[i]! + 1n;
    left -= 1n;
  }
  const slices = share.map((q) => (q + 1n) * lotSize);
  const planned = slices.reduce((a, q) => a + q, 0n);
  return { slices, plannedQty: planned, droppedQty: totalQty - planned };
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}
export { MAX_ALGO_SEED };
