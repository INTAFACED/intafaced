import type { ReactNode } from 'react';
import { marketName } from '../../../../data';
import { displayAmount } from '../../../../shared/money';
import type { ProtectionView, VenueApi, VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import { SendReviewSheet } from '../desk/SendReviewSheet';
import { useSendReview } from '../../venue/use-send-review';
import { useVenueApi } from '../../venue/VenueKit';
import { samePrice } from './exit-figures';
import { LostStops } from './LostStops';
import { ReviewRows, type ReviewRow } from './ProtectReview';
import { samePosition, stopLeft, stopsLost, type CancelTerms, type StopLost } from './stop-cover';
import { venueProtectCopy } from './venue-protect-copy';

export interface Leaving {
  readonly orders: readonly VenueOrder[];
  readonly positions: readonly VenuePosition[];
  readonly lost: readonly StopLost[];
  readonly terms: CancelTerms;
  readonly resting: readonly VenueOrder[];
  readonly engine: readonly ProtectionView[] | null;
  readonly asOf: string;
}

const rests = (o: VenueOrder) => o.status === 'open' || o.status === 'partially_filled';
const idOf = (o: VenueOrder) => o.venueClientOrderId?.toLowerCase() ?? '';

export async function leavingNow(
  venue: VenueApi,
  owner: string,
  chosen: (resting: readonly VenueOrder[]) => readonly VenueOrder[],
): Promise<Leaving | null> {
  const [orders, positions, listed] = await Promise.all([venue.openOrders(owner), venue.positions(owner), venue.protections(owner)]);
  if (!orders.ok || !positions.ok) return null;
  const going = chosen(orders.data.value);
  const cover = { positions: positions.data.value, openOrders: orders.data.value, leaving: new Set(going.map(idOf)) };
  return {
    orders: going,
    positions: positions.data.value,
    lost: stopsLost({ ...cover, protections: listed.ok ? listed.data.protections : [] }),
    terms: stopsLost(cover).length > 0 ? { removesStop: true } : {},
    resting: orders.data.value,
    engine: listed.ok ? listed.data.protections : null,
    asOf: orders.data.asOf,
  };
}

type Lost = Pick<Leaving, 'terms' | 'lost'>;

export const losesTheSame = (was: Lost, now: Lost): boolean =>
  was.terms.removesStop === now.terms.removesStop &&
  was.lost.length === now.lost.length &&
  was.lost.every((lost, i) => {
    const other = now.lost[i]!;
    return lost.covers === other.covers && samePosition(lost.position, other.position);
  });

interface OneLeaving extends Lost {
  readonly order: VenueOrder;
  readonly position: VenuePosition | null;
  readonly stop: ReturnType<typeof stopLeft> | null;
  readonly asOf: string | null;
}

interface OneAsk {
  readonly id: string;
  readonly row: VenueOrder | null;
}

const asTheRowHasIt = (order: VenueOrder): OneLeaving => ({ order, position: null, stop: null, lost: [], terms: {}, asOf: null });

export function useOrderDrop({
  owner,
  markets = [],
  send,
}: {
  owner: string | null;
  markets?: readonly VenueMarket[];
  send: (order: VenueOrder, terms: CancelTerms) => Promise<unknown>;
}): { cancel: (order: VenueOrder) => void; cancelId: (id: string) => void; busy: string | null; review: ReactNode } {
  const { t } = venueProtectCopy.useCopy();
  const venue = useVenueApi();
  const one = async ({ id, row }: OneAsk): Promise<{ value: OneLeaving } | { why: string }> => {
    const now = owner ? await leavingNow(venue, owner, (resting) => resting.filter((o) => idOf(o) === id)).catch(() => null) : null;
    if (!now) return row && !row.trigger ? { value: asTheRowHasIt(row) } : { why: t('Review unread') };
    const order = now.orders[0];
    if (!order) return { why: row?.trigger ? t('Review gone') : t('Review order gone') };
    const position = now.positions.find((p) => p.symbol === order.symbol) ?? null;
    const stop =
      position && now.engine
        ? stopLeft(position, { openOrders: now.resting, protections: now.engine, leaving: new Set(now.orders.map(idOf)) })
        : null;
    return { value: { order, position, stop, lost: now.lost, terms: now.terms, asOf: now.asOf } };
  };
  const review = useSendReview<OneAsk, OneLeaving>({
    scope: `order-drop:${owner ?? ''}`,
    read: async (ask) => {
      const now = await one(ask);
      return 'why' in now ? { ok: false, why: now.why } : { ok: true, value: now.value };
    },
    check: async (was) => {
      const now = await one({ id: idOf(was.order), row: was.order });
      if ('why' in now) return now;
      return sameCancel(was, now.value) ? 'same' : 'changed';
    },
    send: async ({ order, terms }) => void (await send(order, terms)),
    noAnswer: t('Review unread'),
  });
  const shown = review.shown;
  return {
    cancel: (order) => {
      if (!order.venueClientOrderId) return;
      if (rests(order)) void review.open({ id: idOf(order), row: order });
      else void send(order, {});
    },
    cancelId: (id) => void review.open({ id: id.toLowerCase(), row: null }),
    busy: review.leaving?.order.venueClientOrderId ?? null,
    review: shown ? (
      <SendReviewSheet
        review={review}
        testId="protect-cancel-review"
        title={
          shown.order.trigger
            ? t('Cancel review title', { kind: kindOf(t, shown.order).toLowerCase(), symbol: shown.order.symbol })
            : t('Cancel order review title', { symbol: shown.order.symbol })
        }
        backLabel={t('Keep order')}
        confirmLabel={t('Cancel confirm')}
        asOf={shown.asOf}
      >
        <DropFacts shown={shown} market={markets.find((m) => m.symbol === shown.order.symbol) ?? null} />
      </SendReviewSheet>
    ) : review.problem ? (
      <p className="lt-callout lt-callout-bad" role="alert" data-testid="order-cancel-problem">
        {review.problem}
      </p>
    ) : null,
  };
}

const sameCancel = (was: OneLeaving, now: OneLeaving): boolean => {
  if (!losesTheSame(was, now)) return false;
  if (!was.order.trigger || !now.order.trigger) return !was.order.trigger && !now.order.trigger;
  return (
    samePrice(now.order.trigger.price, was.order.trigger.price) &&
    samePrice(now.order.remaining, was.order.remaining) &&
    samePosition(was.position, now.position)
  );
};

type PT = ReturnType<typeof venueProtectCopy.useCopy>['t'];

const kindOf = (t: PT, { trigger }: VenueOrder) =>
  trigger?.role === 'stop_loss' ? t('kind_stop_loss') : trigger?.role === 'take_profit' ? t('kind_take_profit') : t('Trigger order');

const baseOf = (symbol: string) => marketName(symbol).split(/[-/]/)[0] ?? symbol;

function DropFacts({ shown, market }: { shown: OneLeaving; market: VenueMarket | null }) {
  const { t } = venueProtectCopy.useCopy();
  const { order, position, stop, lost, asOf } = shown;
  const unit = market?.baseAsset ?? baseOf(order.symbol);
  const base = (value: string) => `${displayAmount(value)} ${unit}`;
  const quote = (value: string) => `${displayAmount(value)}${market ? ` ${market.quoteAsset}` : ''}`;
  const size = `${t(`order_side_${order.side}`)} ${base(order.remaining)}`;
  const rows: ReviewRow[] = [
    ...(order.trigger
      ? [
          ['kind', t('Review kind'), kindOf(t, order), order.trigger.role] as const,
          ['trigger', t('Review trigger now'), quote(order.trigger.price), order.trigger.price] as const,
        ]
      : []),
    [
      'order',
      t('Review order'),
      order.reduceOnly ? t('Review order value', { side: t(`order_side_${order.side}`), size: base(order.remaining) }) : size,
      order.remaining,
    ],
    ...(order.trigger ? [] : [['price', t('Review price'), quote(order.price), order.price] as const]),
    ...(position
      ? [['position', t('Review position'), `${t(`side_${position.side}`)} ${base(position.size)}`, position.size] as const]
      : market === null || market.kind === 'spot' || asOf === null
        ? []
        : [['position', t('Review position'), t('Review no position'), ''] as const]),
    ...(position && lost.length === 0
      ? [
          [
            'stop-left',
            t('Review stop left'),
            stop === null
              ? t('Stop left unread')
              : stop.covers === null
                ? t('Stop left none')
                : stop.whole
                  ? t('Stop left whole')
                  : t('Stop left part', { covers: base(stop.covers) }),
            stop?.covers ?? '',
          ] as const,
        ]
      : []),
  ];
  return (
    <>
      <LostStops lost={lost} unitOf={() => unit} />
      <ReviewRows rows={rows} />
      {asOf === null ? (
        <p className="lt-hint" data-testid="order-cancel-unread">
          {t('Review order unread')}
        </p>
      ) : null}
    </>
  );
}
