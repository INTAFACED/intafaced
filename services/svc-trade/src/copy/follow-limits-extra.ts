import { parseAmount, sub, type Amount } from '@intafaced/ledger-client';
import { ORDER_FINAL, isOrderStatus } from '../spot/order-status.js';
import { CopyError } from './errors.js';
import { mirrorDivergence } from './mirror-events.js';

const SLIPPAGE_BPS_MIN = 1;
const SLIPPAGE_BPS_MAX = 10_000;
const CONCURRENT_MAX = 2_147_483_647;

export function mirrorOccupiesConcurrencySlot(status: string | null | undefined): boolean {
  if (status == null) return true;
  const trimmed = status.trim();
  if (!trimmed) return true;
  return !(isOrderStatus(trimmed) && ORDER_FINAL[trimmed]);
}

export function presentLimit(raw: string | number | null | undefined): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const trimmed = String(raw).trim();
  return trimmed ? trimmed : undefined;
}

export function parseOptionalSlippageBps(raw: number | null | undefined, owner: 'follower' | 'leader'): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= SLIPPAGE_BPS_MIN && raw <= SLIPPAGE_BPS_MAX) return raw;
  throw new CopyError(
    `${owner} slippage cap must be an integer from ${SLIPPAGE_BPS_MIN} to ${SLIPPAGE_BPS_MAX}`,
    'trade.copy_envelope_invalid',
  );
}

export function parseOptionalConcurrent(raw: number | null | undefined, owner: 'follower' | 'leader'): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= CONCURRENT_MAX) return raw;
  throw new CopyError(`${owner} concurrency cap must be an integer of at least 1`, 'trade.copy_envelope_invalid');
}

export function parseOptionalDrawdown(raw: string | null | undefined, owner: 'follower' | 'leader'): Amount | undefined {
  const presentRaw = presentLimit(raw);
  if (!presentRaw) return undefined;
  return parsePositiveLimit(presentRaw, 'drawdown', owner);
}

export function parsePositiveLimit(raw: string, axis: 'allocation' | 'loss' | 'drawdown', owner: 'follower' | 'leader'): Amount {
  let amount: Amount;
  try {
    amount = parseAmount(raw);
  } catch {
    throw new CopyError(`${owner} ${axis} limit must be a valid decimal amount`, 'trade.copy_envelope_invalid');
  }
  if (amount <= 0n) {
    throw new CopyError(`${owner} ${axis} limit must be strictly positive`, 'trade.copy_envelope_invalid');
  }
  return amount;
}

export function assertLeverageUnsupported(raw: string | number | null | undefined): void {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw)) {
      throw new CopyError('maxLeverage must be a finite number', 'trade.copy_envelope_invalid');
    }
  } else if (raw !== undefined && raw !== null && typeof raw !== 'string') {
    throw new CopyError('maxLeverage must be a number or a decimal string', 'trade.copy_envelope_invalid');
  }
  if (presentLimit(raw) === undefined) return;
  throw new CopyError('Copy places spot limit orders only — leverage is unsupported', 'trade.copy_leverage_unsupported');
}

export function assertCopySlippage(input: {
  capBps: number | null | undefined;
  followerPrice: Amount;
  leaderPrice: Amount | null | undefined;
}): void {
  if (input.capBps === undefined || input.capBps === null) return;
  if (input.leaderPrice === undefined || input.leaderPrice === null) {
    throw new CopyError('Slippage cannot be evaluated: leaderFillPrice is missing', 'trade.copy_limit_unevaluable');
  }
  const divergence = mirrorDivergence(input.followerPrice, input.leaderPrice);
  if (divergence.basisPoints == null) {
    throw new CopyError(`Slippage cannot be evaluated: ${divergence.code ?? 'leaderFillPrice'} is missing`, 'trade.copy_limit_unevaluable');
  }
  const magnitude = divergence.basisPoints < 0n ? -divergence.basisPoints : divergence.basisPoints;
  if (magnitude > BigInt(input.capBps)) {
    throw new CopyError(
      `Mirror divergence ${magnitude.toString()} bps exceeds slippage cap ${input.capBps}`,
      'trade.copy_slippage_exceeded',
    );
  }
}

export function assertCopyConcurrency(openCount: number, cap: number | null | undefined): void {
  if (cap === undefined || cap === null) return;
  if (!Number.isInteger(openCount) || openCount < 0) {
    throw new CopyError('Concurrency cannot be evaluated: orderState is missing', 'trade.copy_limit_unevaluable');
  }
  if (openCount >= cap) {
    throw new CopyError(`Open mirrored orders ${openCount} are not below the concurrency cap ${cap}`, 'trade.copy_concurrency_exceeded');
  }
}

export function drawdownDecision(peak: Amount | null, current: Amount, cap: Amount): { readonly peak: Amount; readonly stop: boolean } {
  const next = peak === null || current > peak ? current : peak;
  const drop = sub(next, current);
  if (drop >= cap) {
    return { peak: peak ?? current, stop: true };
  }
  return { peak: next, stop: false };
}
