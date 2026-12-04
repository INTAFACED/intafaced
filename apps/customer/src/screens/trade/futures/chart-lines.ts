/**
 * The perp desk chart's lines from the venue account: the position's entry, stop, target and liquidation, and the
 * person's other open orders on the market, each named and drawn as the chart look says (which order kinds, whether
 * open positions show, and the open P&L as an amount or a percent of the entry value).
 */
import type { ProtectionView } from '@intafaced/contracts/trade-venue-door';
import type { VenueOrder, VenuePosition } from '../../../features/trade/venue-api';
import { displayAmount, parseAmount } from '../../../shared/money';
import { drawsOrderKind, orderKindOf, pnlPercentOf, type ChartLook, type OrderKind, type PnlUnit } from '../../charts/chart-look';
import type { ChartOrderLine } from '../chart/PriceChart';
import { exitOf } from './exit-figures';
import type { PositionLine } from './risk-strip';
import type { futuresVenueCopy } from './venue-copy';

type T = ReturnType<typeof futuresVenueCopy.useCopy>['t'];

/** Orders that are live on the venue: resting, part filled, or a trigger waiting for its price. */
const LIVE_ORDER = new Set(['open', 'partially_filled']);

/** An exit's colour, whichever side closes the position: a target up, a stop down, as the lines that drag. */
const exitTone = (role: string): ChartOrderLine['tone'] => (role === 'take_profit' ? 'up' : role === 'stop_loss' ? 'down' : undefined);

/**
 * The person's open trigger orders on this market as lines, each at its trigger and named with its kind, side and what
 * is left of it; only the kinds the chart's look shows. A resting order with no trigger is drawn by `restingLines`, and
 * a held position's first stop and first target are the lines that drag (ExitLines), so those are left out here; every
 * further stop and target is drawn.
 */
export function openOrderLines(
  symbol: string,
  position: VenuePosition | undefined,
  orders: readonly VenueOrder[],
  look: ChartLook,
  t: T,
): ChartOrderLine[] {
  const held = position !== undefined && parseAmount(position.size) > 0n;
  const dragged = held ? [exitOf(position, orders, 'stop_loss'), exitOf(position, orders, 'take_profit')] : [];
  return orders.flatMap((order) => {
    if (order.symbol !== symbol || !order.trigger) return [];
    if (!LIVE_ORDER.has(order.status) && order.trigger?.state !== 'waiting') return [];
    if (dragged.includes(order)) return [];
    const kind = orderKindOf(order);
    const price = order.trigger?.price ?? order.price;
    if (!drawsOrderKind(look, kind) || parseAmount(price) <= 0n) return [];
    return [
      {
        price,
        side: order.side,
        tone: order.reduceOnly ? exitTone(order.trigger.role) : undefined,
        title: t('Line order', {
          kind: t(order.reduceOnly && order.trigger.role === 'take_profit' ? 'Order kind takeProfit' : `Order kind ${kind}`),
          side: t(order.side === 'buy' ? 'Line buy' : 'Line sell'),
          size: displayAmount(order.remaining),
        }),
      },
    ];
  });
}

/** The order kind a protection our engine holds is shown or hidden as. */
const protectionKind = (kind: ProtectionView['kind']): OrderKind =>
  kind === 'trailing_stop' ? 'trailingStop' : kind === 'stop_limit' ? 'stopLimit' : 'stopMarket';

/**
 * The armed protections our engine holds on this market (a trailing stop, a stop on the index), each a line where it would
 * trigger now. One that rests on the venue is an open order there and drawn from it, so it is left out here. An exit
 * is drawn only beside the position it closes (a sell beside a long, a buy beside a short): with none, there is no
 * exit to draw (#13399).
 */
export function engineProtectionLines(
  symbol: string,
  protections: readonly ProtectionView[],
  position: Pick<VenuePosition, 'symbol' | 'side'> | null,
  look: ChartLook,
  t: T,
): ChartOrderLine[] {
  return protections.flatMap((one) => {
    const price = one.currentTrigger ?? one.triggerPrice;
    const kind = protectionKind(one.kind);
    if (one.symbol !== symbol || one.restsOn !== 'engine' || one.status !== 'armed' || price === null) return [];
    if (position?.symbol !== symbol || position.side !== (one.side === 'sell' ? 'long' : 'short')) return [];
    if (!drawsOrderKind(look, kind) || parseAmount(price) <= 0n) return [];
    return [
      {
        price,
        side: one.side,
        tone: exitTone(one.role),
        title: t('Line order', {
          kind: t(one.role === 'take_profit' ? 'Order kind takeProfit' : `Order kind ${kind}`),
          side: t(one.side === 'buy' ? 'Line buy' : 'Line sell'),
          size: displayAmount(one.quantity),
        }),
      },
    ];
  });
}

export function chartLineOf(line: PositionLine, t: T, position: VenuePosition | undefined, pnlUnit: PnlUnit = 'amount'): ChartOrderLine {
  const signed = (v: string | null) => (v === null ? '' : `${v.startsWith('-') ? '' : '+'}${displayAmount(v, 2)}`);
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
        result: pnlUnit === 'percent' ? (percent === null ? '' : `${percent.startsWith('-') ? '' : '+'}${percent}`) : signed(line.result),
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
