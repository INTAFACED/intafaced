import type { ProtectionView } from '@intafaced/contracts/trade-venue-door';
import type { VenueOrder, VenuePosition } from '../../venue-api';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { moneyAtCent } from '../../venue/own-step';
import { drawsOrderKind, orderKindOf, pnlPercentOf, type ChartLook, type OrderKind, type PnlUnit } from '../../../charts';
import type { ChartOrderLine } from '../chart/PriceChart';
import { closableSize, exitOf } from './exit-figures';
import { venueCopy } from '../../venue/venue-copy';
import { entryKindOf } from '../../venue/waiting-entry';
import { onDesk, signedText } from './signed';
import type { PositionLine } from './risk-strip';
import type { futuresVenueCopy } from './venue-copy';

type T = ReturnType<typeof futuresVenueCopy.useCopy>['t'];

const LIVE_ORDER = new Set(['open', 'partially_filled']);

const exitTone = (role: string): ChartOrderLine['tone'] => (role === 'take_profit' ? 'up' : role === 'stop_loss' ? 'down' : undefined);
const exitKind = (role: string): Pick<ChartOrderLine, 'kind'> =>
  role === 'take_profit' ? { kind: 'target' } : role === 'stop_loss' ? { kind: 'stop' } : {};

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
    const entry = entryKindOf(order);
    if (!drawsOrderKind(look, kind) || parseAmount(price) <= 0n) return [];
    const title = t('Line order', {
      kind: entry
        ? venueCopy.t(`type_${entry}`)
        : t(order.reduceOnly && order.trigger.role === 'take_profit' ? 'Order kind takeProfit' : `Order kind ${kind}`),
      side: t(order.side === 'buy' ? 'Line buy' : 'Line sell'),
      size: displayAmount(order.remaining),
    });
    return [
      {
        price,
        side: order.side,
        tone: order.reduceOnly ? exitTone(order.trigger.role) : undefined,
        ...(order.reduceOnly ? exitKind(order.trigger.role) : {}),
        size: order.remaining,
        full: title,
        title,
      },
    ];
  });
}

const protectionKind = (kind: ProtectionView['kind']): OrderKind =>
  kind === 'trailing_stop' ? 'trailingStop' : kind === 'stop_limit' ? 'stopLimit' : 'stopMarket';

export function engineProtectionLines(
  symbol: string,
  protections: readonly ProtectionView[] | null,
  position: Pick<VenuePosition, 'symbol' | 'side'> | null,
  look: ChartLook,
  t: T,
): ChartOrderLine[] {
  return (protections ?? []).flatMap((one) => {
    const price = one.currentTrigger ?? one.triggerPrice;
    const kind = protectionKind(one.kind);
    if (one.symbol !== symbol || one.restsOn !== 'engine' || one.status !== 'armed' || price === null) return [];
    if (position?.symbol !== symbol || position.side !== (one.side === 'sell' ? 'long' : 'short')) return [];
    if (!drawsOrderKind(look, kind) || parseAmount(price) <= 0n) return [];
    const title = t('Line order', {
      kind: t(one.role === 'take_profit' ? 'Order kind takeProfit' : `Order kind ${kind}`),
      side: t(one.side === 'buy' ? 'Line buy' : 'Line sell'),
      size: displayAmount(one.quantity),
    });
    return [{ price, side: one.side, tone: exitTone(one.role), ...exitKind(one.role), size: one.quantity, full: title, title }];
  });
}

export function asLastKnown(line: ChartOrderLine, t: T): ChartOrderLine {
  const known = (words: string) => t('Line last known', { words });
  const { title, entry } = line;
  return {
    ...line,
    ...(title === undefined ? {} : { title: known(title) }),
    ...(entry ? { entry: { ...entry, words: known(`${entry.side} ${entry.size}`), result: '' } } : {}),
  };
}

const sized = (size: string | null, of: string): Pick<ChartOrderLine, 'size' | 'of'> =>
  size === null ? {} : parseAmount(size) < parseAmount(of) ? { size, of } : { size };

export function chartLineOf(line: PositionLine, t: T, position: VenuePosition | undefined, pnlUnit: PnlUnit = 'amount'): ChartOrderLine {
  const tagged = (v: string) => `${v.startsWith('-') ? '' : '+'}${v}`;
  const signed = (v: string | null) => (v === null ? '' : tagged(onDesk(moneyAtCent(v), displayAmount(v, 2))));
  const written = (tag: string) => onDesk(signedText(tag), tag);
  const side = position?.side === 'short' ? 'sell' : 'buy';
  if (line.kind === 'entry') {
    const percent = pnlUnit === 'percent' && position ? pnlPercentOf(line.result, position.entryPrice, position.size) : null;
    const words = {
      side: t(position?.side === 'short' ? 'side_short' : 'side_long'),
      size: position?.size ?? '',
      result: pnlUnit === 'percent' ? (percent === null ? '' : tagged(percent)) : signed(line.result),
    };
    return {
      price: line.price,
      side,
      tone: 'neutral',
      dashed: false,
      title: t(pnlUnit === 'percent' ? 'Line entry percent' : 'Line entry', { ...words, result: written(words.result) }),
      kind: line.kind,
      entry: { ...words, result: words.result && pnlUnit === 'percent' ? `${words.result}%` : words.result },
    };
  }
  if (line.kind === 'liquidation') return { price: line.price, side, tone: 'neutral', title: t('Line liquidation'), kind: line.kind };
  return {
    price: line.price,
    side,
    tone: line.kind === 'stop' ? 'down' : 'up',
    dashed: false,
    title: t(line.kind === 'stop' ? 'Line stop' : 'Line target', { result: written(signed(line.result)) }),
    kind: line.kind,
    ...(line.order && position ? sized(closableSize(line.order, position), position.size) : {}),
  };
}
