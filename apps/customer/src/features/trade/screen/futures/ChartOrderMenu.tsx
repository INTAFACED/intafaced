import type { ReactNode } from 'react';
import { MenuAt, type MenuGroupSpec, type MenuItemSpec } from '@intafaced/ui/lit';
import { pricePane, scaleWidthOf } from '../../../../shared/chart-overlay';
import { displayAmount, parseAmount } from '../../../../shared/money';
import type { ChartHost } from '../../../charts';
import type { VenueMarket, VenueOrder } from '../../venue-api';
import { useVenueBest } from '../../venue/live-reads';
import { chartOrderMenuCopy } from './chart-orders-copy';

type Side = VenueOrder['side'];
type Box = { x: number; y: number; width: number; height: number };

const FROM_POINTER_PX = 6;
const FROM_EDGE_PX = 8;
const MENU_WIDE_PX = 320;
const FRAME_PX = 50;
const ROW_PX = 36;
const ROWS_IN_VIEW = 4;
const NEW_PRICE_PX = 95;

const sameOrder = (one: VenueOrder, two: VenueOrder) =>
  one.side === two.side && one.price === two.price && parseAmount(one.remaining) === parseAmount(two.remaining);

export const olderFirst = (one: VenueOrder, two: VenueOrder): number => {
  const [a, b] = [one.venueOrderId ?? '', two.venueOrderId ?? ''];
  return a.length - b.length || a.localeCompare(b);
};

export function menuRoom(host: ChartHost, orders: number, starts: boolean): Box | undefined {
  const { left, top, width } = host.element.getBoundingClientRect();
  const pane = pricePane(host);
  const plot = { x: left, y: top + pane.top, width: width - scaleWidthOf(host.main), height: pane.height };
  const tall = FRAME_PX + ROW_PX * Math.min(orders, ROWS_IN_VIEW) + (starts ? NEW_PRICE_PX : 0) + 2 * FROM_EDGE_PX;
  if (plot.width >= MENU_WIDE_PX + 2 * FROM_EDGE_PX && plot.height >= tall) return plot;
  return host.element.closest('.pd-room')?.getBoundingClientRect();
}

export function ChartOrderMenu({
  market,
  orders,
  price,
  refusal,
  onChange,
  onCancel,
  onStart,
  room,
  ...at
}: {
  market: VenueMarket;
  orders: readonly VenueOrder[];
  price: string | null;
  refusal: string | null;
  onChange: (order: VenueOrder) => void;
  onCancel: (order: VenueOrder) => void;
  onStart: (side: Side, price: string) => void;
  room: Box | undefined;
  anchor: HTMLElement | { getBoundingClientRect: () => DOMRect };
  finalFocus: () => boolean;
  onClose: () => void;
}) {
  const { t } = chartOrderMenuCopy.useCopy();
  const read = useVenueBest(market.symbol);
  const book = read.failure === null ? read.data?.value : undefined;
  const crosses = (side: Side, limit: string): boolean => {
    const across = side === 'buy' ? book?.ask : book?.bid;
    if (!across) return false;
    return side === 'buy' ? parseAmount(limit) >= parseAmount(across) : parseAmount(limit) <= parseAmount(across);
  };
  const rowOf = (order: VenueOrder): MenuGroupSpec => {
    const size = displayAmount(order.remaining);
    const side = t(order.side === 'buy' ? 'Buy' : 'Sell');
    const shown = displayAmount(order.price);
    const facts = [
      ...(parseAmount(order.filled) > 0n ? [t('Order part', { filled: displayAmount(order.filled) })] : []),
      ...(order.reduceOnly ? [t('Order reduces')] : []),
      ...(order.venueOrderId && orders.some((one) => one !== order && sameOrder(one, order))
        ? [t('Order ref', { id: order.venueOrderId })]
        : []),
    ];
    const named = t('Order title', { side, size, base: market.baseAsset, price: shown });
    const act = (key: 'change' | 'cancel', label: ReactNode, onSelect: () => void): MenuItemSpec => ({
      key,
      label,
      name: [t(key === 'change' ? 'Change named' : 'Cancel named', { order: named }), ...facts].join(', '),
      onSelect,
      testId: `chart-order-${key}`,
    });
    return {
      key: order.venueClientOrderId ?? '',
      title: (
        <>
          <span className="chart-nearby-order">
            <b data-side={order.side}>{side}</b> {size} {market.baseAsset}
          </span>
          <span className="chart-nearby-price">{shown}</span>
          {facts.length > 0 ? <span className="chart-nearby-facts">{facts.join(' · ')}</span> : null}
        </>
      ),
      items: [
        { ...act('change', t('Edit short'), () => onChange(order)), disabled: refusal !== null },
        act('cancel', t('Cancel short'), () => onCancel(order)),
      ],
    };
  };
  const startItem = (side: Side, limit: string): MenuItemSpec => ({
    key: `limit-${side}`,
    label: t(side === 'buy' ? 'Start buy' : 'Start sell'),
    ...(refusal === null && crosses(side, limit) ? { hint: t('May fill') } : {}),
    disabled: refusal !== null,
    onSelect: () => onStart(side, limit),
    testId: `chart-start-${side}`,
  });
  return (
    <MenuAt
      {...at}
      label={t('Menu name')}
      heading={
        <>
          <b>{market.symbol}</b>
          {orders.length > 0 ? <span>{t('Menu nearby')}</span> : null}
        </>
      }
      groups={orders.map(rowOf)}
      foot={
        price === null
          ? null
          : {
              key: 'start',
              title: refusal ?? t('New limit', { price: displayAmount(price) }),
              items: [startItem('buy', price), startItem('sell', price)],
            }
      }
      place={{ sideOffset: FROM_POINTER_PX, alignOffset: FROM_POINTER_PX, collisionPadding: FROM_EDGE_PX, collisionBoundary: room }}
      className="chart-nearby"
      testId="chart-order-menu"
    />
  );
}
