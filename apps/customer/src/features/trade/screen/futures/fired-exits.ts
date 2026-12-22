import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueFill } from '../../venue-api';
import { formatSigned, groupVenueFillsByOrder, type VenueFillGroup, type VenueOrderHistoryEntry } from '../../venue/venue-fill-groups';
import { entryKindOf } from '../../venue/waiting-entry';

const SAME_MOMENT_MS = 5_000;

export interface FiredExit {
  readonly as: 'stop_loss' | 'take_profit' | 'liquidation';
  readonly symbol: string;
  readonly side: 'buy' | 'sell';
  readonly amount: string;
  readonly price: string | null;
  readonly trigger: string | null;
  readonly at: string;
  readonly result: string | null;
  readonly fee: string | null;
  readonly asset: string | null;
  readonly stillOpen: string | null;
}

export type Closing = VenueFillGroup & { readonly first: VenueFill; readonly last: VenueFill };

const isZero = (amount: string) => parseAmount(amount) === 0n;

function reduces(fill: VenueFill): boolean {
  if (fill.positionBefore === undefined) return fill.realisedPnl !== null && !isZero(fill.realisedPnl);
  return !isZero(fill.positionBefore) && fill.positionBefore.startsWith('-') === (fill.side === 'buy');
}

export const newestFillAt = (fills: readonly VenueFill[]): number => fills.reduce((at, fill) => Math.max(at, Date.parse(fill.filledAt)), 0);

export function closingsSince(fills: readonly VenueFill[], since: number): Closing[] {
  return groupVenueFillsByOrder(fills)
    .filter((group) => group.fills.every(reduces) && newestFillAt(group.fills) > since)
    .map((group) => ({ ...group, first: group.fills.at(-1)!, last: group.fills[0]! }));
}

function orderOf({ first }: Closing, history: readonly VenueOrderHistoryEntry[]): VenueOrderHistoryEntry | undefined {
  const own = first.venueClientOrderId?.toLowerCase() ?? null;
  return history.find(({ order, placedAt }) => {
    if (order.symbol !== first.symbol || order.side !== first.side) return false;
    const id = order.venueClientOrderId?.toLowerCase() ?? null;
    if (id !== null || own !== null) return id === own;
    return Math.abs(Date.parse(first.filledAt) - Date.parse(order.trigger?.triggeredAt ?? placedAt)) <= SAME_MOMENT_MS;
  });
}

function stillOpenAfter({ fills, amount }: Closing): string | null {
  const before = fills.flatMap((fill) => (fill.positionBefore === undefined ? [] : [parseAmount(fill.positionBefore.replace(/^-/, ''))]));
  if (before.length < fills.length) return null;
  const left = before.reduce((most, one) => (one > most ? one : most), 0n) - parseAmount(amount);
  return left < 0n ? null : formatAmount(left);
}

export function firedExit(closing: Closing, history: readonly VenueOrderHistoryEntry[]): FiredExit | 'not-listed' | null {
  const order = orderOf(closing, history)?.order;
  if (!order || order.trigger?.state === 'waiting') return 'not-listed';
  const liquidated = order.origin === 'liquidation';
  if (!liquidated && (order.trigger?.state !== 'triggered' || entryKindOf(order) !== null)) return null;
  const as = liquidated ? 'liquidation' : order.trigger?.role === 'take_profit' ? 'take_profit' : 'stop_loss';
  const { first, last, venueFee, builderFee } = closing;
  return {
    as,
    symbol: first.symbol,
    side: first.side,
    amount: closing.amount,
    price: closing.average,
    trigger: order.trigger?.price ?? null,
    at: last.filledAt,
    result: closing.realisedPnl,
    fee: venueFee === null || builderFee === null ? null : formatSigned(parseAmount(venueFee) + parseAmount(builderFee)),
    asset: closing.feeAsset,
    stillOpen: stillOpenAfter(closing),
  };
}
