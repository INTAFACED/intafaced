/**
 * The perp desk chart's lines from the venue account: the position's entry, stop, target and liquidation, and the
 * person's other open orders on the market, each named and drawn as the chart look says (which order kinds, whether
 * open positions show, and the open P&L as an amount or a percent of the entry value).
 */
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import type { VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
import { displayAmount, parseAmount } from '../../../shared/money';
import { drawsOrderKind, orderKindOf, pnlPercentOf, type ChartLook, type PnlUnit } from '../../charts/chart-look';
import type { ChartOrderLine } from '../chart/PriceChart';
import type { PositionLine } from './risk-strip';
import type { futuresVenueCopy } from './venue-copy';

type T = ReturnType<typeof futuresVenueCopy.useCopy>['t'];

/** Orders that are live on the venue: resting, part filled, or a trigger waiting for its price. */
const LIVE_ORDER = new Set(['open', 'partially_filled']);

/**
 * The person's open trigger orders on this market as lines, each at its trigger and named with its kind, side and what
 * is left of it; only the kinds the chart's look shows. A resting order with no trigger is drawn by `restingLines`, and
 * a held position's reduce-only triggers are its stop and target, drawn as their own lines, so both are left out here.
 */
export function openOrderLines(
  symbol: string,
  position: VenuePosition | undefined,
  orders: readonly VenueOrder[],
  look: ChartLook,
  t: T,
): ChartOrderLine[] {
  const held = position !== undefined && parseAmount(position.size) > 0n;
  return orders.flatMap((order) => {
    if (order.symbol !== symbol || !order.trigger) return [];
    if (!LIVE_ORDER.has(order.status) && order.trigger?.state !== 'waiting') return [];
    if (held && order.reduceOnly && order.trigger) return [];
    const kind = orderKindOf(order);
    const price = order.trigger?.price ?? order.price;
    if (!drawsOrderKind(look, kind) || parseAmount(price) <= 0n) return [];
    return [
      {
        price,
        side: order.side,
        title: t('Line order', {
          kind: t(`Order kind ${kind}`),
          side: t(order.side === 'buy' ? 'Line buy' : 'Line sell'),
          size: displayAmount(order.remaining),
        }),
      },
    ];
  });
}

export function chartLineOf(
  line: PositionLine,
  t: T,
  position: VenuePosition | undefined,
  pnlUnit: PnlUnit = 'amount',
  hidden = false,
): ChartOrderLine {
  const signed = (v: string | null) => (hidden ? HIDDEN_MASK : v === null ? '' : `${v.startsWith('-') ? '' : '+'}${displayAmount(v, 2)}`);
  const side = position?.side === 'short' ? 'sell' : 'buy';
  if (line.kind === 'entry') {
    const percent = pnlUnit === 'percent' && position ? pnlPercentOf(line.result, position.entryPrice, position.size) : null;
    return {
      price: line.price,
      side,
      tone: 'neutral',
      dashed: false,
      title: t(pnlUnit === 'percent' ? 'Line entry percent' : 'Line entry', {
        side: t(position?.side === 'short' ? 'side_short' : 'side_long'),
        size: position?.size ?? '',
        result: hidden
          ? HIDDEN_MASK
          : pnlUnit === 'percent'
            ? percent === null
              ? ''
              : `${percent.startsWith('-') ? '' : '+'}${percent}`
            : signed(line.result),
      }),
    };
  }
  if (line.kind === 'liquidation') return { price: line.price, side, tone: 'neutral', title: t('Line liquidation') };
  return {
    price: line.price,
    side,
    tone: line.kind === 'stop' ? 'down' : 'up',
    dashed: false,
    title: t(line.kind === 'stop' ? 'Line stop' : 'Line target', { result: signed(line.result) }),
  };
}
