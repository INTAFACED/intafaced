import type { ReactNode } from 'react';
import { displayAmount } from '../../../../shared/money';
import type { VenueApi, VenueMarket, VenueOrder, VenuePosition } from '../../venue-api';
import { SendReviewSheet } from '../../venue/SendReviewSheet';
import { useSendReview } from '../../venue/use-send-review';
import { useVenueApi } from '../../venue/VenueKit';
import { samePrice } from './exit-figures';
import { LostStops } from './LostStops';
import { ReviewRows, type ReviewRow } from './ProtectReview';
import { samePosition, stopsLost, type CancelTerms, type StopLost } from './stop-cover';
import { venueProtectCopy } from './venue-protect-copy';

export interface Leaving {
  readonly orders: readonly VenueOrder[];
  readonly positions: readonly VenuePosition[];
  readonly lost: readonly StopLost[];
  readonly terms: CancelTerms;
  readonly asOf: string;
}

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
    asOf: orders.data.asOf,
  };
}

export const losesTheSame = (was: Leaving, now: Leaving): boolean =>
  was.terms.removesStop === now.terms.removesStop &&
  was.lost.length === now.lost.length &&
  was.lost.every((lost, i) => {
    const other = now.lost[i]!;
    return lost.covers === other.covers && samePosition(lost.position, other.position);
  });

interface OneLeaving extends Leaving {
  readonly order: VenueOrder;
  readonly position: VenuePosition | null;
}

export function useOrderDrop({
  owner,
  markets,
  send,
}: {
  owner: string | null;
  markets: readonly VenueMarket[];
  send: (order: VenueOrder, terms: CancelTerms) => Promise<unknown>;
}): { cancel: (order: VenueOrder) => void; review: ReactNode } {
  const { t } = venueProtectCopy.useCopy();
  const venue = useVenueApi();
  const one = async (id: string): Promise<{ value: OneLeaving } | { why: string }> => {
    const now = owner ? await leavingNow(venue, owner, (resting) => resting.filter((o) => idOf(o) === id)) : null;
    if (!now) return { why: t('Review unread') };
    const order = now.orders[0];
    if (!order) return { why: t('Review gone') };
    return { value: { ...now, order, position: now.positions.find((p) => p.symbol === order.symbol) ?? null } };
  };
  const review = useSendReview<string, OneLeaving>({
    scope: `order-drop:${owner ?? ''}`,
    read: async (id) => {
      const now = await one(id);
      return 'why' in now ? { ok: false, why: now.why } : { ok: true, value: now.value };
    },
    check: async (was) => {
      const now = await one(idOf(was.order));
      if ('why' in now) return now;
      const { order, position } = now.value;
      const same =
        samePrice(order.remaining, was.order.remaining) &&
        samePrice(order.trigger?.price, was.order.trigger?.price) &&
        samePosition(was.position, position) &&
        losesTheSame(was, now.value);
      return same ? 'same' : 'changed';
    },
    send: async ({ order, terms }) => void (await send(order, terms)),
    noAnswer: t('Review unread'),
  });
  return {
    cancel: (order) => {
      if (order.trigger && order.venueClientOrderId) void review.open(idOf(order));
      else void send(order, {});
    },
    review: review.shown ? (
      <SendReviewSheet
        review={review}
        testId="protect-cancel-review"
        title={t('Cancel review title', { kind: kindOf(t, review.shown.order).toLowerCase(), symbol: review.shown.order.symbol })}
        confirmLabel={t('Cancel confirm')}
        asOf={review.shown.asOf}
      >
        <DropFacts shown={review.shown} market={markets.find((m) => m.symbol === review.shown!.order.symbol) ?? null} />
      </SendReviewSheet>
    ) : review.problem ? (
      <p className="lt-callout lt-callout-bad" role="alert" data-testid="order-cancel-problem">
        {review.problem}
      </p>
    ) : null,
  };
}

type PT = ReturnType<typeof venueProtectCopy.useCopy>['t'];

const kindOf = (t: PT, { trigger }: VenueOrder) =>
  trigger?.role === 'stop_loss' ? t('kind_stop_loss') : trigger?.role === 'take_profit' ? t('kind_take_profit') : t('Trigger order');

function DropFacts({ shown, market }: { shown: OneLeaving; market: VenueMarket | null }) {
  const { t } = venueProtectCopy.useCopy();
  const { order, position, lost } = shown;
  const base = (value: string) => `${displayAmount(value)} ${market?.baseAsset ?? order.symbol}`;
  const quote = (value: string) => `${displayAmount(value)}${market ? ` ${market.quoteAsset}` : ''}`;
  const size = `${t(`order_side_${order.side}`)} ${base(order.remaining)}`;
  const rows: ReviewRow[] = [
    ['kind', t('Review kind'), kindOf(t, order), order.trigger?.role ?? ''],
    ...(order.trigger ? [['trigger', t('Review trigger now'), quote(order.trigger.price), order.trigger.price] as const] : []),
    [
      'order',
      t('Review order'),
      order.reduceOnly ? t('Review order value', { side: t(`order_side_${order.side}`), size: base(order.remaining) }) : size,
      order.remaining,
    ],
    ...(market?.kind === 'spot'
      ? []
      : [
          position
            ? (['position', t('Review position'), `${t(`side_${position.side}`)} ${base(position.size)}`, position.size] as const)
            : (['position', t('Review position'), t('Review no position'), ''] as const),
        ]),
  ];
  return (
    <>
      <LostStops lost={lost} unitOf={() => market?.baseAsset ?? order.symbol} />
      <ReviewRows rows={rows} />
    </>
  );
}
