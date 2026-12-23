import { dec, ZERO } from '../../../../data/decimal';
import { displayAmount } from '../../../../shared/money';
import type { OrderIntent, VenueMarket, VenueOrder, VenuePosition, VenueUp } from '../../venue-api';
import { deskName } from '../../venue/desk-name';
import type { ReviewCheck, ReviewRead } from '../../venue/use-send-review';
import { heldKeys, outcomeText, useVenueApi, type ActionResult, type RunAction } from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { useSessionRefused } from '../../venue/VenueSession';
import { sendOneCancel } from './cancel-one';
import { closeOrder } from './close-order';
import { lostClosesOf, quoteOf, readBackLostCloses, sendClose } from './closes-asked';
import { useBalance } from './desk-view';
import { restingExits, samePrice } from './exit-figures';
import type { CloseQuote } from './FlattenReviewSheet';
import { closesNow, partClosed, type KeptSize } from './keep-size';
import { keepSizeCopy } from './keep-size-copy';
import { smallestWords, underSmallestOrder } from './smallest-order';
import { futuresVenueCopy } from './venue-copy';

export type KeepAsk = Pick<KeptSize, 'symbol' | 'side'> & { readonly keep: string };
export interface KeepLeg {
  readonly ask: KeepAsk;
  readonly market: VenueMarket;
  readonly position: VenuePosition;
  readonly intent: OrderIntent;
  readonly part: number;
  readonly quote: CloseQuote | null;
  /** Its own stop and target. They go only once the whole position is closed. */
  readonly exits: readonly VenueOrder[];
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
const idsOf = (orders: readonly VenueOrder[]) =>
  orders
    .map((one) => one.venueClientOrderId!.toLowerCase())
    .sort()
    .join();
const isOpen = (one: VenuePosition) => (dec(one.size) ?? ZERO) > ZERO;
const neverLeft = ({ kind }: ActionResult) => kind === 'refused' || kind === 'rejected' || kind === 'wallet_failed';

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
    const quote = await quoteOf(venue, owner, intent);
    return { ask, market, position, intent, part, quote, exits: part === 100 ? exitsOf(position, now.orders) : [] };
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
    const same = legs.every(({ position: was, part, exits }) => {
      const is = now.positions.find((one) => one.symbol === was.symbol && one.side === was.side);
      return is !== undefined && samePrice(is.size, was.size) && (part < 100 || idsOf(exitsOf(is, now.orders)) === idsOf(exits));
    });
    return same ? 'same' : 'changed';
  }

  /** The venue may drop these itself once the position is closed, so only what still rests is cancelled. */
  async function cancelExits(exits: readonly VenueOrder[]): Promise<boolean> {
    const ids = new Set(exits.map((one) => one.venueClientOrderId));
    const resting = async () => {
      const orders = await venue.openOrders(owner).catch(() => null);
      return orders?.ok ? orders.data.value.filter((one) => ids.has(one.venueClientOrderId)) : null;
    };
    const keysHeld = heldKeys(owner);
    for (const order of (await resting()) ?? exits) {
      const key = keysHeld.get(order.venueClientOrderId!);
      await sendOneCancel({ run, owner, order, key, cancelsPerAction: status.cancelsPerAction ?? 0, terms: { removesStop: true } });
    }
    return (await resting())?.length === 0;
  }

  async function send({ legs }: KeepReview): Promise<readonly KeepSaid[]> {
    const said: KeepSaid[] = [];
    for (const { position, intent, part, exits } of legs) {
      const { symbol } = position;
      const answer = await sendClose(run, owner, { position, intent, part, sentBefore: false });
      const filled = answer.kind === 'outcome' && answer.outcome.accepted && answer.outcome.order?.status === 'filled';
      const exitsStay = filled && exits.length > 0 && !(await cancelExits(exits));
      const outcome = f('Close sent', {
        amount: shown(displayAmount(intent.amount)),
        asset: nameOf(symbol),
        outcome: outcomeText(v, answer),
      });
      const unanswered = answer.kind === 'unknown' || answer.kind === 'waiting';
      const stopKept = unanswered && restingExits(position, exits, 'stop_loss').length > 0;
      said.push({
        symbol,
        good: filled && !exitsStay,
        again: !filled && !unanswered,
        text: exitsStay
          ? t('Said exits stay', { symbol: nameOf(symbol) })
          : stopKept
            ? `${outcome} ${t('Said stop kept', { symbol: nameOf(symbol) })}`
            : outcome,
      });
      onDone();
      if (sessionRefused(answer) || neverLeft(answer)) break;
    }
    return said;
  }

  return { read, check, send };
}
