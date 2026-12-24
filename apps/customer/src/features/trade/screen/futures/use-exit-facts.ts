import { useRef } from 'react';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { priceAtTick } from '../../venue/own-step';
import type { ReviewCheck, ReviewRead } from '../../venue/use-send-review';
import { useVenueApi } from '../../venue/VenueKit';
import type { ExitReview, LineKind } from './ExitLineReview';
import { closableSize, exitOf, samePrice } from './exit-figures';
import { exitLinesCopy } from './exit-lines-copy';
import { targetSize, type TakeShare } from './point-price';
import { onTheWay } from './pointed-path';
import { sameJudgement } from './stop-cover';
import { closingSide, firesAtOnce, protectionClientId } from './venue-protect-logic';
import { deskName } from '../../venue/desk-name';

export type ExitDraft = { symbol: string; kind: LineKind; to: string; venueClientOrderId: string | null; share?: TakeShare };

/** The orders a review counted because they fill before its price, as they were then. */
const countedIn = ({ position, to, size, order, orders }: ExitReview): string =>
  onTheWay({ position, mark: position.markPrice, to, size, basis: null, orders: orders.filter((one) => one !== order) })
    .met.map((one) => [one.venueClientOrderId ?? one.venueOrderId, one.remaining, one.price, one.trigger?.price].join(' '))
    .join();

export function useExitFacts(
  owner: string,
  { tickSize, lotSize }: { tickSize: string | undefined; lotSize: string | undefined },
  /** Whether the review's result counts the orders that fill on the way to its price, so that a change in them asks again. */
  { counts = false }: { counts?: boolean } = {},
) {
  const { t } = exitLinesCopy.useCopy();
  const venue = useVenueApi();
  const counter = useRef(0);

  async function read(ask: ExitDraft): Promise<ReviewRead<ExitReview>> {
    const [p, o] = await Promise.all([venue.positions(owner), venue.openOrders(owner)]);
    if (!p.ok || !o.ok) return { ok: false, why: t('Line not read') };
    const { symbol } = ask;
    const held = p.data.value.find((x) => x.symbol === symbol && parseAmount(x.size) > 0n);
    if (!held) return { ok: false, why: t('Line position gone', { symbol: deskName(symbol) }) };
    const facts = { kind: ask.kind, to: ask.to, position: held, orders: o.data.value, readAt: o.data.asOf };
    const role = ask.kind === 'target' || ask.kind === 'take' ? 'take_profit' : 'stop_loss';
    const placed = (size: string): ReviewRead<ExitReview> =>
      passed('mark') ?? {
        ok: true,
        value: { ...facts, size, share: ask.share, order: null, clientOrderId: protectionClientId(Date.now(), counter.current++) },
      };
    const passed = (triggerSource: string): ReviewRead<ExitReview> | null => {
      const has = firesAtOnce({ kind: role, side: closingSide(held.side), triggerSource, triggerPrice: ask.to }, held.markPrice);
      if (has === null) return null;
      const words = { kind: t(`kind_${role}`), price: displayAmount(ask.to), mark: priceAtTick(held.markPrice, tickSize) };
      return { ok: false, why: t(`Line fires ${has}`, words) };
    };
    if (ask.kind === 'entry') {
      const resting = exitOf(held, o.data.value, 'stop_loss')?.trigger;
      if (resting) return { ok: false, why: t('Line stop exists', { symbol: deskName(symbol), price: displayAmount(resting.price) }) };
      return placed(held.size);
    }
    if (ask.kind === 'take') {
      const size = targetSize(held, o.data.value, { price: ask.to, share: ask.share ?? 'rest', lot: lotSize ?? '' });
      return size === null ? { ok: false, why: t('Line nothing to take', { symbol: deskName(symbol) }) } : placed(size);
    }
    const order = o.data.value.find((x) => x.venueClientOrderId === ask.venueClientOrderId && x.trigger?.state === 'waiting');
    if (!order) return { ok: false, why: t('Line order gone') };
    const size = closableSize(order, held) ?? order.remaining;
    return passed(order.trigger?.source ?? 'mark') ?? { ok: true, value: { ...facts, size, order, clientOrderId: null } };
  }

  async function check(reviewed: ExitReview): Promise<ReviewCheck> {
    const { kind, to, share, position: was, order: wasOrder } = reviewed;
    const now = await read({ symbol: was.symbol, kind, to, share, venueClientOrderId: wasOrder?.venueClientOrderId ?? null });
    if (!now.ok) return { why: now.why };
    if (!now.value) return 'changed';
    const { position: is, order: isOrder } = now.value;
    const same =
      was.side === is.side &&
      samePrice(was.size, is.size) &&
      samePrice(was.entryPrice, is.entryPrice) &&
      samePrice(reviewed.size, now.value.size) &&
      sameJudgement(was, is, to) &&
      (!counts || countedIn(reviewed) === countedIn(now.value)) &&
      (wasOrder === null ||
        (samePrice(wasOrder.trigger?.price, isOrder?.trigger?.price) &&
          samePrice(wasOrder.price, isOrder?.price) &&
          wasOrder.remaining === isOrder?.remaining));
    return same ? 'same' : 'changed';
  }

  return { read, check };
}
