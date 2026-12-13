import { SCALE } from '@intafaced/money-math';
import type { Preview } from '../../trade-api';
import { formatAmount } from '../../../../shared/money';
import { exitSideOff, maxAmount, portionOf, scaled, type OrderType, type Side } from './order-math';

export const bpsToRatio = (bps: number): string => formatAmount((BigInt(bps) * SCALE) / 10_000n);

export function holdShort(preview: Pick<Preview, 'holdAsset' | 'holdAmount'>, spendAsset: string, available: string | null): boolean {
  if (preview.holdAsset !== spendAsset) return false;
  const hold = scaled(preview.holdAmount);
  const free = scaled(available);
  return hold !== null && free !== null && hold > free;
}

export type LiveState = 'idle' | 'checking' | 'ok' | 'blocked' | 'error';
export type GateReason = 'signedOut' | 'closed' | 'pending' | 'exitSide' | 'invalid' | 'checking' | 'refused' | 'error' | 'short' | null;

export function gateSubmit(args: {
  signedIn: boolean;
  marketOpen: boolean;
  pending: boolean;
  side: Side;
  type: OrderType;
  checkedOk: boolean;
  live: LiveState;
  short: boolean;
  busy: boolean;
}): { canSend: boolean; reason: GateReason } {
  const reason: GateReason = !args.signedIn
    ? 'signedOut'
    : !args.marketOpen
      ? 'closed'
      : exitSideOff(args.side, args.type)
        ? 'exitSide'
        : args.pending
          ? 'pending'
          : !args.checkedOk
            ? 'invalid'
            : args.live === 'checking' || args.live === 'idle'
              ? 'checking'
              : args.live === 'blocked'
                ? 'refused'
                : args.live === 'error'
                  ? 'error'
                  : args.short
                    ? 'short'
                    : null;
  return { canSend: reason === null && !args.busy, reason };
}

export function feeRate(preview: Pick<Preview, 'feeBps'> | null): string | null {
  return preview && preview.feeBps !== null ? bpsToRatio(preview.feeBps) : null;
}

export function rebateRate(preview: Pick<Preview, 'feeRole' | 'makerRebateBps'> | null, mayRest = false): string | null {
  if (!preview || (preview.feeRole !== 'maker' && !mayRest) || !preview.makerRebateBps) return null;
  return bpsToRatio(preview.makerRebateBps);
}

export function exitFeeLines(
  preview: Pick<Preview, 'exitFees'>,
): Array<{ leg: 'takeProfit' | 'stopLoss'; fee: string; asset: string; ratio: string }> {
  const exit = preview.exitFees;
  if (!exit) return [];
  return (['takeProfit', 'stopLoss'] as const).map((leg) => ({
    leg,
    fee: exit[leg].estimatedFee,
    asset: exit[leg].feeAsset,
    ratio: bpsToRatio(exit[leg].feeBps),
  }));
}

export function sizeFor(args: {
  side: Side;
  type: OrderType;
  price: string;
  available: string | null;
  lotSize: string;
  protectionPrice: string | null;
  stopLimit?: string;
  percent: 25 | 50 | 75 | 100;
}): { amount: string | null; needsPrice: boolean } {
  const max = maxAmount({
    side: args.side,
    type: args.type,
    price: args.price,
    available: args.available,
    market: { lotSize: args.lotSize },
    protectionPrice: args.protectionPrice,
    stopLimit: args.stopLimit,
  });
  if (max === null) return { amount: null, needsPrice: args.available !== null };
  return { amount: portionOf(max, args.percent, args.lotSize), needsPrice: false };
}
