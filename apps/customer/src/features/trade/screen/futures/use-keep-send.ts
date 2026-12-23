import { dec, ZERO } from '../../../../data/decimal';
import { displayAmount } from '../../../../shared/money';
import type { OrderIntent, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import { deskName } from '../../venue/desk-name';
import type { ReviewCheck, ReviewRead } from '../../venue/use-send-review';
import { heldKeys, orderPrice, outcomeText, useVenueApi, word, type ActionResult, type RunAction } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { SETTLED_STATUSES } from '../../venue/venue-words';
import { useSessionRefused } from '../../venue/VenueSession';
import { sendOneCancel } from './cancel-one';
import { closeOrder } from './close-order';
import { closeAverage } from './close-prices';
import { lostClosesOf, quoteOf, readBackLostCloses, sendClose } from './closes-asked';
import { useBalance } from './desk-view';
import { restingExits, samePrice } from './exit-figures';
import type { CloseQuote } from './FlattenReviewSheet';
import { closesNow, partClosed, type KeptSize } from './keep-size';
import { keepSizeCopy } from './keep-size-copy';
import { smallestWords, underSmallestOrder } from './smallest-order';
import type { CancelTerms } from './stop-cover';
import { futuresVenueCopy } from './venue-copy';
import { waitsToOpen } from './waiting-orders';

export type KeepAsk = Pick<KeptSize, 'symbol' | 'side'> & { readonly keep: string };
export interface KeepLeg {
  readonly ask: KeepAsk;
  readonly market: VenueMarket;
  readonly position: VenuePosition;
  readonly intent: OrderIntent;
  readonly part: number;
  readonly quote: CloseQuote | null;
  /** What the book gives for this size on average. Null while the book isn't read: then only the worst price is known. */
  readonly average: string | null;
  /** Its own stop and target. They go only once the whole position is closed. */
  readonly exits: readonly VenueOrder[];
  /** What could open this coin again. It goes before the close, so nothing can fill while the close is on its way. */
  readonly opens: readonly VenueOrder[];
}
export interface KeepReview {
  readonly legs: readonly KeepLeg[];
  readonly readAt: string;
}
/** `again` says that the size is still to be done, so it stays typed. */
export interface KeepSaid {
  readonly symbol: string;
  readonly good: boolean;
  readonly again: boolean;
  readonly text: string;
}

/** This position's own stop and target. An exit that waits for another entry order belongs to that order, and stays with it. */
const exitsOf = (position: VenuePosition, orders: readonly VenueOrder[]) =>
  (['stop_loss', 'take_profit'] as const)
    .flatMap((role) => restingExits(position, orders, role))
    .filter((one) => one.venueClientOrderId !== null);
const opensOn = (symbol: string, orders: readonly VenueOrder[]) => orders.filter((one) => one.symbol === symbol && waitsToOpen(one));
const idsOf = (orders: readonly VenueOrder[]) =>
  orders
    .map((one) => (one.venueClientOrderId ?? one.venueOrderId ?? '').toLowerCase())
    .sort()
    .join();
const isOpen = (one: VenuePosition) => (dec(one.size) ?? ZERO) > ZERO;
const BOOK_LEVELS = 20;
const BOOK_MAX_MS = 3_000;

const neverLeft = ({ kind }: ActionResult) => kind === 'refused' || kind === 'rejected' || kind === 'wallet_failed';
const cancelled = (answer: ActionResult | null) =>
  answer?.kind === 'outcome' && answer.outcome.accepted && answer.outcome.legs?.[0]?.accepted !== false;

/** What is left of orders that had to go. `gone` left before their cancel was taken, so any of them may have filled. */
interface AfterCancel {
  readonly left: readonly VenueOrder[] | null;
  readonly gone: readonly VenueOrder[];
}
const NOTHING_LEFT: AfterCancel = { left: [], gone: [] };

/** Closes what a typed size leaves over, for several positions behind one review. */
export function useKeepSend({
  owner,
  perps,
  run,
  status,
  onDone,
}: {
  owner: string;
  perps: readonly VenueMarket[];
  run: RunAction;
  status: Pick<VenueUp, 'closeSlippageBps' | 'cancelsPerAction'>;
  onDone: () => void;
}) {
  const { t } = keepSizeCopy.useCopy();
  const f = futuresVenueCopy.useCopy().t;
  const v = venueCopy.useCopy().t;
  const shown = useBalance();
  const venue = useVenueApi();
  const sessionRefused = useSessionRefused();
  const marketOf = (symbol: string) => perps.find((one) => one.symbol === symbol);
  const nameOf = (symbol: string) => deskName(marketOf(symbol)?.baseAsset ?? symbol);

  async function account() {
    const [p, o] = await Promise.all([venue.positions(owner), venue.openOrders(owner)]);
    return p.ok && o.ok ? { positions: p.data.value.filter(isOpen), orders: o.data.value, readAt: o.data.asOf } : null;
  }

  async function legOf(ask: KeepAsk, now: NonNullable<Awaited<ReturnType<typeof account>>>): Promise<KeepLeg | { why: string }> {
    const words = { symbol: nameOf(ask.symbol) };
    const market = marketOf(ask.symbol);
    const position = now.positions.find((one) => one.symbol === ask.symbol);
    if (!market) return { why: t('Not listed', words) };
    if (!position) return { why: t('Gone', words) };
    if (position.side !== ask.side) return { why: t('Flipped', words) };
    const closes = closesNow(position, ask.keep);
    if (closes === null) return { why: t('Smaller', words) };
    if (lostClosesOf(owner, position).length > 0) return { why: t('Unanswered', words) };
    const part = partClosed(position, closes);
    const small = underSmallestOrder(market, { size: closes, markPrice: position.markPrice });
    if (small && part < 100) {
      const { worth, least } = smallestWords(small);
      return { why: t('Small', { ...words, size: shown(displayAmount(closes)), worth: shown(worth), least, quote: market.quoteAsset }) };
    }
    const intent = await closeOrder(venue, { owner, position, market, amount: closes, closeSlippageBps: status.closeSlippageBps ?? null });
    const [quote, book] = await Promise.all([
      quoteOf(venue, owner, intent),
      venue.book(ask.symbol, BOOK_LEVELS, AbortSignal.timeout(BOOK_MAX_MS)).catch(() => null),
    ]);
    const average = book?.ok ? closeAverage(position, book.data.value, { amount: closes, worst: intent.price }) : null;
    const [exits, opens] = part === 100 ? [exitsOf(position, now.orders), opensOn(ask.symbol, now.orders)] : [[], []];
    return { ask, market, position, intent, part, quote, average, exits, opens };
  }

  async function read(asks: readonly KeepAsk[]): Promise<ReviewRead<KeepReview>> {
    await Promise.all(asks.map((ask) => readBackLostCloses(venue, owner, ask)));
    const now = await account();
    if (!now) return { ok: false, why: t('Unread') };
    const legs: KeepLeg[] = [];
    for (const leg of await Promise.all(asks.map((ask) => legOf(ask, now)))) {
      if ('why' in leg) return { ok: false, why: leg.why };
      legs.push(leg);
    }
    return { ok: true, value: legs.length > 0 ? { legs, readAt: now.readAt } : null };
  }

  async function check({ legs }: KeepReview): Promise<ReviewCheck> {
    const now = await account();
    if (!now) return { why: t('Unread') };
    const same = legs.every(({ position: was, part, exits, opens }) => {
      const is = now.positions.find((one) => one.symbol === was.symbol && one.side === was.side);
      if (is === undefined || !samePrice(is.size, was.size)) return false;
      return part < 100 || (idsOf(exitsOf(is, now.orders)) === idsOf(exits) && idsOf(opensOn(is.symbol, now.orders)) === idsOf(opens));
    });
    return same ? 'same' : 'changed';
  }

  /** The venue may drop some of these itself, a stop once its position is closed, so only what still rests is cancelled. */
  async function cancelAll(orders: readonly VenueOrder[], terms: CancelTerms): Promise<AfterCancel> {
    if (orders.length === 0) return NOTHING_LEFT;
    const idOf = (one: VenueOrder) => one.venueClientOrderId ?? one.venueOrderId;
    const ids = new Set(orders.map(idOf));
    const resting = async () => {
      const now = await venue.openOrders(owner).catch(() => null);
      return now?.ok ? now.data.value.filter((one) => ids.has(idOf(one))) : null;
    };
    const keysHeld = heldKeys(owner);
    const taken = new Set<string | null>();
    for (const order of (await resting()) ?? orders) {
      const key = keysHeld.get(order.venueClientOrderId ?? '');
      const answer = await sendOneCancel({ run, owner, order, key, cancelsPerAction: status.cancelsPerAction ?? 0, terms });
      if (cancelled(answer)) taken.add(idOf(order));
    }
    const left = await resting();
    if (left === null) return { left, gone: [] };
    const missed = orders.filter((one) => !taken.has(idOf(one)) && !left.some((now) => idOf(now) === idOf(one)));
    const filledNone = await Promise.all(missed.map(endedUnfilled));
    return { left, gone: missed.filter((_one, i) => !filledNone[i]) };
  }
  async function endedUnfilled({ venueClientOrderId: id, filled: before }: VenueOrder): Promise<boolean> {
    const back = id === null ? null : await venue.orderByClientId(owner, id).catch(() => null);
    const now = back?.ok ? back.data.value : null;
    return now != null && SETTLED_STATUSES.includes(now.status) && samePrice(now.filled, before);
  }

  const named = (orders: readonly VenueOrder[]) =>
    orders
      .map((one) =>
        t('Order named', {
          side: word(v, 'side', one.side),
          amount: shown(displayAmount(one.remaining)),
          symbol: nameOf(one.symbol),
          price: displayAmount(orderPrice(one)),
        }),
      )
      .join(', ');
  function opensSaid(symbol: string, { left, gone }: AfterCancel): string | null {
    const words = { symbol: nameOf(symbol) };
    if (left === null) return t('Said opens unread', words);
    const said = [
      ...(left.length > 0 ? [t('Said opens stay', { ...words, orders: named(left) })] : []),
      ...(gone.length > 0 ? [t('Said opens filled', { ...words, orders: named(gone) })] : []),
    ];
    return said.length > 0 ? said.join(' ') : null;
  }

  async function send({ legs }: KeepReview): Promise<readonly KeepSaid[]> {
    const said: KeepSaid[] = [];
    for (const { position, intent, part, exits, opens } of legs) {
      const { symbol } = position;
      const reopens = await cancelAll(opens, {});
      const answer = await sendClose(run, owner, { position, intent, part, sentBefore: false });
      const filled = answer.kind === 'outcome' && answer.outcome.accepted && answer.outcome.order?.status === 'filled';
      const mayHoldMore = reopens.gone.length > 0;
      const exitsStay = filled && !mayHoldMore && (await cancelAll(exits, { removesStop: true })).left?.length !== 0;
      const outcome = f('Close sent', {
        amount: shown(displayAmount(intent.amount)),
        asset: nameOf(symbol),
        outcome: outcomeText(v, answer),
      });
      const unanswered = answer.kind === 'unknown' || answer.kind === 'waiting';
      const stopKept = (unanswered || (filled && mayHoldMore)) && restingExits(position, exits, 'stop_loss').length > 0;
      const waits = opensSaid(symbol, reopens);
      said.push({
        symbol,
        good: filled && !exitsStay && waits === null,
        again: !filled && !unanswered,
        text: [
          exitsStay ? t('Said exits stay', { symbol: nameOf(symbol) }) : outcome,
          ...(stopKept ? [t('Said stop kept', { symbol: nameOf(symbol) })] : []),
          ...(waits === null ? (filled || opens.length === 0 ? [] : [t('Said opens went', { symbol: nameOf(symbol) })]) : [waits]),
        ].join(' '),
      });
      onDone();
      if (sessionRefused(answer) || neverLeft(answer)) break;
    }
    return said;
  }

  return { read, check, send };
}
