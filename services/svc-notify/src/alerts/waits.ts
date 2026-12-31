import { WAIT_FRAME_MS, WAIT_LONGEST_MS, waitSchema, type AlertWait, type WaitFrame, type WaitPlan } from '@intafaced/contracts/alert-wait';
import { conditionWords, frameWords } from '@intafaced/conditions';
import { compareDecimalStrings } from './decimal.js';
import type { Notification } from '../store.js';
import type { MarkQuote, PriceAlert } from './types.js';

/**
 * A waiting order: a price alert that carries what to prepare when it happens. The exchange's own candles decide: a close is
 * read from the finished candle, and any span nobody was watching is read back from them before we say what happened in it.
 */

export type WaitSpan = { readonly from: Date; readonly to: Date };

export type VenueCandleRead = { readonly openAt: Date; readonly high: string; readonly low: string; readonly close: string };
export type VenueCandlesRead =
  | { readonly kind: 'ok'; readonly venueId: string; readonly asOf: Date; readonly candles: readonly VenueCandleRead[] }
  | { readonly kind: 'unavailable'; readonly detail: string };
export type CandleReader = (
  symbol: string,
  interval: '1m' | WaitFrame,
  span: { readonly since: Date; readonly before: Date },
) => Promise<VenueCandlesRead>;

/** The exchange we trade on right now. */
export type Exchange = { readonly id: string; readonly practice: boolean };

/**
 * Written on another exchange than the one we trade on now. Practice money came after the first waiting orders, so one that names no
 * exchange was not written there.
 */
export const isElsewhere = ({ venue }: AlertWait, here: Exchange): boolean => (venue ? venue !== here.id : here.practice);

/** Prices of one exchange only: what comes from any other is no price for this order. */
export function pricesOf(here: Exchange | null, { mark, candles }: { readonly mark: MarkQuote; readonly candles: CandleReader }) {
  const detail = 'the exchange of this price is not the one the order was written on';
  const own = mark.kind !== 'ok' || (here !== null && mark.venueId === here.id);
  const readOwn: CandleReader = async (symbol, interval, span) => {
    const read = await candles(symbol, interval, span);
    return read.kind !== 'ok' || (here !== null && read.venueId === here.id) ? read : { kind: 'unavailable', detail };
  };
  return { mark: own ? mark : ({ kind: 'unavailable', reason: 'refused', detail } as const), candles: readOwn };
}

export type WaitVerdict =
  | { readonly kind: 'hold'; readonly judgedTo: Date | null }
  | { readonly kind: 'fire'; readonly price: string; readonly at: Date; readonly late: WaitSpan | null }
  | { readonly kind: 'ended'; readonly unread: WaitSpan | null }
  | { readonly kind: 'unread'; readonly detail: string };

export type WaitingAlert = PriceAlert & { readonly wait: AlertWait; readonly expiresAt: Date };

/** The exchange may still add a trade to a candle in the first moments after its last second. */
export const CANDLE_SETTLES_MS = 5_000;
/** A longer gap than this between two looks is a span nobody watched. */
export const UNWATCHED_AFTER_MS = 60_000;
/** An answer to a candle that closed longer ago than this comes late, and says so. */
const LATE_AFTER_MS = 120_000;
/** How long after its end a waiting order still tries to learn what happened. */
const LEARNS_FOR_MS = 15 * 60_000;
const CLOCKS_APART_MS = 2_000;
const MINUTE_MS = 60_000;
const MINUTES_PER_READ = 600;

const later = (a: Date, b: Date): Date => (a > b ? a : b);
const earlier = (a: Date, b: Date): Date => (a < b ? a : b);
const plus = (at: Date, ms: number): Date => new Date(at.getTime() + ms);
const boundary = (at: Date, frameMs: number): Date => new Date(Math.floor(at.getTime() / frameMs) * frameMs);

export const isWaiting = (alert: PriceAlert): alert is WaitingAlert => Boolean(alert.wait) && alert.expiresAt !== null;

/** From when on nothing has been judged yet: the last look, or the moment the person set it or turned it back on. */
const openFrom = (alert: PriceAlert): Date => alert.checkedAt ?? alert.updatedAt;

const reached = (alert: PriceAlert, price: string): boolean => {
  const order = compareDecimalStrings(price, alert.targetPrice);
  return alert.direction === 'above' ? order >= 0 : order <= 0;
};
const closedBeyond = (alert: PriceAlert, close: string): boolean => {
  const order = compareDecimalStrings(close, alert.targetPrice);
  return alert.direction === 'above' ? order > 0 : order < 0;
};

/** `watchingSince`: when this process began to look, so that a service still starting beside it is given time to answer. */
export type WaitWorld = { readonly now: Date; readonly candles: CandleReader; readonly watchingSince: Date };

export async function judgeWait(alert: WaitingAlert, world: WaitWorld & { readonly mark: MarkQuote }): Promise<WaitVerdict> {
  return alert.wait.frame === null ? judgeReached(alert, world) : judgeClose(alert, alert.wait.frame, world);
}

async function judgeClose(alert: WaitingAlert, frame: WaitFrame, { now, candles, watchingSince }: WaitWorld): Promise<WaitVerdict> {
  const frameMs = WAIT_FRAME_MS[frame];
  const from = openFrom(alert);
  const next = plus(boundary(from, frameMs), frameMs);
  const last = earlier(boundary(plus(now, -CANDLE_SETTLES_MS), frameMs), boundary(alert.expiresAt, frameMs));
  if (next <= last) {
    const read = await candles(alert.marketId, frame, { since: plus(next, -frameMs), before: last });
    const untold = (detail: string) => unreadable(alert, { from, now, watchingSince }, detail);
    if (read.kind !== 'ok') return untold(read.detail);
    if (read.asOf < plus(last, CANDLE_SETTLES_MS)) return untold('the candles are older than the close they should tell');
    const finished = read.candles
      .map((candle) => ({ close: candle.close, closedAt: plus(candle.openAt, frameMs) }))
      .filter(({ closedAt }) => closedAt >= next && closedAt <= last)
      .sort((a, b) => a.closedAt.getTime() - b.closedAt.getTime());
    const hit = finished.find(({ close }) => closedBeyond(alert, close));
    if (hit) {
      const late = now.getTime() - hit.closedAt.getTime() > LATE_AFTER_MS;
      return { kind: 'fire', price: hit.close, at: hit.closedAt, late: late ? { from: hit.closedAt, to: now } : null };
    }
  }
  if (now >= plus(alert.expiresAt, CANDLE_SETTLES_MS)) return { kind: 'ended', unread: null };
  return { kind: 'hold', judgedTo: next <= last ? last : null };
}

async function judgeReached(
  alert: WaitingAlert,
  { now, mark, candles, watchingSince }: WaitWorld & { readonly mark: MarkQuote },
): Promise<WaitVerdict> {
  const from = openFrom(alert);
  const ended = now >= alert.expiresAt;
  const until = ended ? alert.expiresAt : now;
  const unwatched = until.getTime() - from.getTime() > UNWATCHED_AFTER_MS;
  if (!ended && mark.kind === 'ok' && reached(alert, mark.price))
    return { kind: 'fire', price: mark.price, at: now, late: unwatched ? { from, to: now } : null };
  if (!unwatched) {
    if (ended) return { kind: 'ended', unread: null };
    return mark.kind === 'ok' ? { kind: 'hold', judgedTo: earlier(mark.at, now) } : { kind: 'unread', detail: mark.detail ?? mark.reason };
  }
  const began = alert.updatedAt;
  const untold = (detail: string) => unreadable(alert, { from, now, watchingSince }, detail);
  for (let since = boundary(from, MINUTE_MS); since < until; since = plus(since, MINUTES_PER_READ * MINUTE_MS)) {
    const before = earlier(plus(since, MINUTES_PER_READ * MINUTE_MS), until);
    const read = await candles(alert.marketId, '1m', { since, before });
    if (read.kind !== 'ok') return untold(read.detail);
    if (plus(read.asOf, CLOCKS_APART_MS) < before) return untold('the candles are older than the span they should tell');
    const touch = read.candles
      .filter(({ openAt }) => openAt >= later(since, began) && openAt < before)
      .sort((a, b) => a.openAt.getTime() - b.openAt.getTime())
      .map((candle) => ({ openAt: candle.openAt, price: alert.direction === 'above' ? candle.high : candle.low }))
      .find(({ price }) => reached(alert, price));
    if (touch) return { kind: 'fire', price: touch.price, at: touch.openAt, late: { from, to: now } };
  }
  return ended ? { kind: 'ended', unread: null } : { kind: 'hold', judgedTo: until };
}

export function unreadable(
  alert: WaitingAlert,
  { from, now, watchingSince }: { readonly from: Date; readonly now: Date; readonly watchingSince: Date },
  detail: string,
): WaitVerdict {
  if (now < plus(later(alert.expiresAt, watchingSince), LEARNS_FOR_MS)) return { kind: 'unread', detail };
  return { kind: 'ended', unread: { from, to: alert.expiresAt } };
}

export type HeldPosition = { readonly side: 'long' | 'short'; readonly size: string };
/** What the account holds in one market right now: null is nothing, 'unknown' is that nobody could say. */
export type PositionReader = (who: {
  readonly userId: string;
  readonly owner: string;
  readonly symbol: string;
}) => Promise<HeldPosition | null | 'unknown'>;

export type WaitStanding = { readonly kind: 'ready' } | { readonly kind: 'gone' } | { readonly kind: 'smaller'; readonly left: string };

/** Whether what the person wanted to close or protect is still there. An order that opens something needs nothing held. */
export function standingOf(plan: WaitPlan, was: string | null, now: HeldPosition | null | 'unknown'): WaitStanding {
  if (plan.do === 'order' || now === 'unknown') return { kind: 'ready' };
  if (now === null || now.side !== plan.side) return { kind: 'gone' };
  return was !== null && compareDecimalStrings(now.size, was) < 0 ? { kind: 'smaller', left: now.size } : { kind: 'ready' };
}

const THE_FRAME: Readonly<Record<WaitFrame, string>> = { '1h': 'the hour', '4h': 'the 4 hours', '1d': 'the day' };
export const utcText = (at: Date): string => `${at.toISOString().slice(0, 19).replace('T', ' ')} UTC`;

export const WAIT_READY = { kind: 'trade.wait.ready', sourceSubject: 'intafaced.notify.wait.ready' } as const;
export const WAIT_ENDED = { kind: 'trade.wait.ended', sourceSubject: 'intafaced.notify.wait.ended' } as const;

const coinOf = (symbol: string): string => (symbol.split(':').at(-1) ?? symbol).replace(/-PERP$/, '');

export type WaitMessage = { readonly titleKey: string; readonly bodyKey: string; readonly params: Notification['params'] };

export function waitMessage(
  alert: WaitingAlert,
  fired: { readonly price: string; readonly at: Date; readonly late: WaitSpan | null },
  standing: WaitStanding,
): WaitMessage {
  const { wait, watch } = alert;
  const how = watch ? 'watched' : wait.frame === null ? 'reached' : 'closed';
  return {
    titleKey: standing.kind === 'gone' ? 'notify.wait.gone.title' : 'notify.wait.ready.title',
    bodyKey: `notify.wait.${how}.${standing.kind}${fired.late ? '.late' : ''}.body`,
    params: {
      market: coinOf(alert.marketId),
      frame: wait.frame === null ? '' : THE_FRAME[wait.frame],
      direction: alert.direction,
      targetPrice: alert.targetPrice,
      markPrice: fired.price,
      ...(watch ? { condition: watch.on === 'close' ? `${conditionWords(watch)} ${frameWords(watch)}` : conditionWords(watch) } : {}),
      firedAt: utcText(fired.at),
      sentence: wait.sentence,
      standing: standing.kind,
      planMarket: coinOf(wait.plan.symbol),
      ...(standing.kind === 'smaller' ? { left: standing.left, was: wait.held ?? '' } : {}),
      ...(fired.late ? { unwatchedFrom: utcText(fired.late.from), unwatchedTo: utcText(fired.late.to) } : {}),
      waitId: alert.id,
      fired: firedWire(fired),
    },
  };
}

/** Its time ran out and part of that time nobody could read the price: say so instead of saying that nothing happened. */
export const waitEndedMessage = (alert: WaitingAlert, unread: WaitSpan): WaitMessage => ({
  titleKey: 'notify.wait.ended.title',
  bodyKey: 'notify.wait.ended.unread.body',
  params: {
    market: coinOf(alert.marketId),
    sentence: alert.wait.sentence,
    unwatchedFrom: utcText(unread.from),
    unwatchedTo: utcText(unread.to),
    waitId: alert.id,
  },
});

/** We trade on another exchange now, so it ends instead of being judged on prices that were never meant. */
export const waitMovedMessage = ({ id, marketId, wait }: PriceAlert & { readonly wait: AlertWait }): WaitMessage => ({
  titleKey: 'notify.wait.moved.title',
  bodyKey: 'notify.wait.moved.body',
  params: { market: coinOf(marketId), sentence: wait.sentence, waitId: id },
});

export const firedWire = (fired: {
  readonly price: string;
  readonly at: Date;
  readonly late: WaitSpan | null;
}): NonNullable<AlertWait['fired']> => ({
  price: fired.price,
  at: fired.at.toISOString(),
  late: fired.late && { from: fired.late.from.toISOString(), to: fired.late.to.toISOString() },
});

export function firedFromWire(raw: unknown): { price: string; at: Date; late: WaitSpan | null } | null {
  const fired = waitSchema.shape.fired.safeParse(raw).data;
  if (!fired) return null;
  return {
    price: fired.price,
    at: new Date(fired.at),
    late: fired.late ? { from: new Date(fired.late.from), to: new Date(fired.late.to) } : null,
  };
}

/** The address that opens the one review for this waiting order. */
export const waitHref = (alert: PriceAlert & { readonly wait: AlertWait }): string =>
  `/trade/futures?symbol=${encodeURIComponent(alert.wait.plan.symbol)}&wait=${encodeURIComponent(alert.id)}`;

/** When a new waiting order ends: when the person said, and never later than the longest one may wait. */
export function waitEnds(asked: Date | null | undefined, now: Date): Date | 'past' | 'too_far' {
  const longest = plus(now, WAIT_LONGEST_MS);
  if (!asked) return longest;
  if (!Number.isFinite(asked.getTime()) || asked <= now) return 'past';
  return asked > longest ? 'too_far' : asked;
}
