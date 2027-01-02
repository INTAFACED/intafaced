import { WATCH_FRAME_MS, type Watch, type WatchFrame } from '@intafaced/contracts/alert-watch';
import {
  atClose,
  atTouch,
  candlesFor,
  comesTrue,
  conditionWords,
  levelWords,
  MOST_CANDLES,
  mostFor,
  ofFact,
  sideName,
  valueWords,
  type Candle,
  type Seen,
  type Verdict,
  type Where,
} from '@intafaced/conditions';
import type { Notification } from '../store.js';
import type { PriceAlert } from './types.js';
import { CANDLE_SETTLES_MS, unreadable, UNWATCHED_AFTER_MS, type WaitingAlert, type WaitVerdict } from './waits.js';

/**
 * An alert on more than one price. The exchange's own candles decide, worked out as the chart works them out. While they can't be read, or are older
 * than what they should tell, nothing rings and nothing is ticked off: the next look goes on from the same place.
 */

export type WatchingAlert = PriceAlert & { readonly watch: Watch };
export const isWatching = (alert: PriceAlert): alert is WatchingAlert => Boolean(alert.watch);

export type WatchCandles = { readonly asOf: Date; readonly venueId: string; readonly candles: readonly Candle[] };
/** One page of candles, oldest first, the unfinished one included when `before` lies ahead of it. Null: nobody can read them. */
export type WatchPage = (
  symbol: string,
  frame: WatchFrame,
  span: { readonly since: Date; readonly before: Date },
) => Promise<WatchCandles | null>;
/** What the market says about itself now, as numbers. A value it doesn't say is NaN. */
export type MarketSays = {
  readonly at: Date;
  readonly price: number;
  readonly funding: number;
  readonly interest: number;
  readonly move: number;
};
export type WatchReader = {
  page: WatchPage;
  says(symbol: string): Promise<MarketSays | null>;
};

/** A finished candle that isn't there by then had no trade in it. */
const CANDLE_COMES_WITHIN_MS = 90_000;
const STALE_MS = 60_000;
/** An answer to a candle that closed longer ago than this comes late, and says so. */
const LATE_AFTER_MS = 120_000;
const PAGE = 720;

const plus = (at: Date, ms: number): Date => new Date(at.getTime() + ms);
const boundary = (at: Date, frameMs: number): Date => new Date(Math.floor(at.getTime() / frameMs) * frameMs);

/** `count`: how far back it goes. `look`: in which look it was read, up to `before`, so that every alert of one look shares one answer and the next look asks anew. */
type Held = WatchCandles & { readonly count: number; readonly before: number; readonly look: number };

type CandleAsk = {
  readonly symbol: string;
  readonly frame: WatchFrame;
  readonly count: number;
  readonly before: Date;
  readonly look: Date;
  /** Never more than this. */
  readonly most?: number;
};

/** Reads a market's candles once and after that only the newest, for every alert that asks. Another exchange's candles never stand beside these. */
export class CandleShelf {
  private readonly held = new Map<string, Held>();
  constructor(
    private readonly page: WatchPage,
    private readonly most = 200,
  ) {}

  /** At least `count` candles that were open before `before`, or as many as the market has. */
  async read({ symbol, frame, count, before, look, most = MOST_CANDLES }: CandleAsk): Promise<WatchCandles | null> {
    const key = `${symbol}|${frame}`,
      frameMs = WATCH_FRAME_MS[frame],
      wanted = Math.min(count, most),
      kept = this.held.get(key),
      last = kept?.candles.at(-1);
    if (kept && kept.count >= wanted && kept.look === look.getTime() && kept.before === before.getTime()) return kept;
    if (kept && last && kept.count >= wanted && before.getTime() - last.t < PAGE * frameMs) {
      // From the one before the last on: both may have been read before their last trades were in.
      const fresh = await this.page(symbol, frame, { since: new Date(Math.min(last.t, before.getTime()) - frameMs), before });
      if (!fresh) return null;
      if (fresh.venueId === kept.venueId) {
        const from = fresh.candles[0]?.t ?? Infinity;
        const candles = [...kept.candles.filter((one) => one.t < from && one.t < before.getTime()), ...fresh.candles].slice(
          -Math.max(kept.count, wanted) - 2,
        );
        return this.keep(key, { ...fresh, candles, count: kept.count, before: before.getTime(), look: look.getTime() });
      }
      this.held.delete(key);
    }
    let candles: readonly Candle[] = [],
      newest: WatchCandles | null = null;
    for (let end = before; candles.length < wanted;) {
      const since = plus(end, -PAGE * frameMs);
      const read = await this.page(symbol, frame, { since, before: end });
      if (!read || (newest && read.venueId !== newest.venueId)) return null;
      newest ??= read;
      candles = [...read.candles, ...candles];
      if (read.candles.length === 0) break;
      end = since;
    }
    if (!newest) return null;
    return this.keep(key, { ...newest, candles, count: wanted, before: before.getTime(), look: look.getTime() });
  }
  private keep(key: string, what: Held): Held {
    this.held.delete(key);
    this.held.set(key, what);
    const oldest = this.held.keys().next();
    if (this.held.size > this.most && !oldest.done) this.held.delete(oldest.value);
    return what;
  }
}

export type WatchVerdict =
  /** `at`: when it happened. `judgedTo`: up to where the candles are looked at after this. */
  | {
      readonly kind: 'fire';
      readonly seen: Seen;
      readonly where: Where;
      readonly at: Date;
      readonly judgedTo: Date;
      readonly late: boolean;
    }
  | { readonly kind: 'hold'; readonly where: Where | null; readonly judgedTo: Date | null }
  | { readonly kind: 'unread'; readonly detail: string };

/** From when on nothing has been judged yet: the last look, or the moment the person set it, changed it or turned it back on. */
const openFrom = (alert: PriceAlert): Date => alert.checkedAt ?? alert.updatedAt;

export async function judgeWatch(
  alert: WatchingAlert,
  /** `venueId`: the only exchange whose candles count. Left out, any does. */
  reader: { shelf: CandleShelf; says: WatchReader['says']; venueId?: string },
  now: Date,
): Promise<WatchVerdict> {
  const { watch, marketId } = alert,
    isOther = ({ venueId }: WatchCandles): boolean => reader.venueId !== undefined && venueId !== reader.venueId;
  if (watch.what.is === 'fact') {
    const says = await reader.says(marketId);
    if (!says) return { kind: 'unread', detail: 'nobody can read the market' };
    if (now.getTime() - says.at.getTime() > STALE_MS) return { kind: 'unread', detail: 'what the market says is old' };
    return touched(ofFact(watch, { t: says.at.getTime(), value: says[watch.what.fact], price: says.price }, alert.lastSide), says.at);
  }
  if (watch.frame === null) return { kind: 'unread', detail: 'no candles are named' };
  const frameMs = WATCH_FRAME_MS[watch.frame],
    count = candlesFor(watch, frameMs, now.getTime()),
    most = mostFor(watch);
  if (watch.on === 'touch') {
    const read = await reader.shelf.read({ symbol: marketId, frame: watch.frame, count, before: now, look: now, most });
    if (!read || isOther(read)) return { kind: 'unread', detail: 'the candles can’t be read' };
    const last = read.candles.at(-1);
    if (now.getTime() - read.asOf.getTime() > STALE_MS) return { kind: 'unread', detail: 'the candles are old' };
    if (!last || last.t < boundary(now, frameMs).getTime() - frameMs) return { kind: 'unread', detail: 'the newest candle is missing' };
    return touched(atTouch(watch, read.candles, alert.lastSide), now);
  }
  const from = openFrom(alert),
    next = plus(boundary(from, frameMs), frameMs),
    last = boundary(plus(now, -CANDLE_SETTLES_MS), frameMs);
  if (next > last) return { kind: 'hold', where: null, judgedTo: null };
  // After a long silence the closes nobody judged yet have to be there too.
  const missed = Math.round((last.getTime() - next.getTime()) / frameMs);
  const read = await reader.shelf.read({ symbol: marketId, frame: watch.frame, count: count + 1 + missed, before: last, look: now, most });
  if (!read || isOther(read)) return { kind: 'unread', detail: 'the candles can’t be read' };
  if (read.asOf < plus(last, CANDLE_SETTLES_MS)) return { kind: 'unread', detail: 'the candles are older than the close they should tell' };
  const newest = read.candles.at(-1);
  if (newest?.t !== last.getTime() - frameMs && now < plus(last, CANDLE_COMES_WITHIN_MS))
    return { kind: 'unread', detail: 'the candle that just closed isn’t there yet' };
  const verdict = atClose(watch, read.candles, next.getTime() - frameMs);
  if (verdict.is === 'unknown') {
    // Without a new candle there is nothing to judge: the market stood still.
    if (newest && newest.t < next.getTime() - frameMs) return { kind: 'hold', where: null, judgedTo: last };
    return { kind: 'unread', detail: 'not enough candles to work it out' };
  }
  if (verdict.is === 'quiet') return { kind: 'hold', where: verdict.where, judgedTo: last };
  const closed = new Date(verdict.seen.t + frameMs);
  return {
    kind: 'fire',
    seen: verdict.seen,
    where: verdict.where,
    at: closed,
    judgedTo: closed,
    late: now.getTime() - closed.getTime() > LATE_AFTER_MS,
  };
}
function touched(verdict: Verdict, at: Date): WatchVerdict {
  if (verdict.is === 'unknown') return { kind: 'unread', detail: 'it can’t be worked out' };
  if (verdict.is === 'quiet') return { kind: 'hold', where: verdict.where, judgedTo: null };
  return { kind: 'fire', seen: verdict.seen, where: verdict.where, at, judgedTo: at, late: false };
}

type WatchedWaitVerdict =
  Exclude<WaitVerdict, { kind: 'hold' }> | { readonly kind: 'hold'; readonly judgedTo: Date | null; readonly where: Where | null };

/** The same for an order that waits: it has an end, and what turned round after that end is nothing it waited for. */
export async function judgeWatchedWait(
  alert: WatchingAlert & WaitingAlert,
  reader: Parameters<typeof judgeWatch>[1],
  { now, watchingSince }: { readonly now: Date; readonly watchingSince: Date },
): Promise<WatchedWaitVerdict> {
  const from = openFrom(alert),
    ends = alert.expiresAt,
    onClose = alert.watch.on === 'close';
  if (!onClose && now >= ends) {
    const unwatched = ends.getTime() - from.getTime() > UNWATCHED_AFTER_MS;
    return { kind: 'ended', unread: unwatched ? { from, to: ends } : null };
  }
  const verdict = await judgeWatch(alert, reader, now);
  if (verdict.kind === 'unread') {
    const told = unreadable(alert, { from, now, watchingSince }, verdict.detail);
    return told.kind === 'hold' ? { ...told, where: null } : told;
  }
  if (verdict.kind === 'fire' && verdict.at <= ends)
    return {
      kind: 'fire',
      price: priceText(verdict.seen.price),
      at: verdict.at,
      late: verdict.late ? { from: verdict.at, to: now } : null,
    };
  if (verdict.kind === 'fire' || now >= plus(ends, CANDLE_SETTLES_MS)) return { kind: 'ended', unread: null };
  return verdict;
}

export const WATCH_RANG = { kind: 'alert.watch.crossed', sourceSubject: 'intafaced.notify.alert.watch.crossed' } as const;
const FRAMES: Readonly<Record<WatchFrame, string>> = { '1m': '1m', '5m': '5m', '15m': '15m', '1h': '1h', '4h': '4h', '1d': 'day' };
const upper = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
export const coinName = (symbol: string): string => (symbol.split(':').at(-1) ?? symbol).replace(/-PERP$/, '');
const utc = (at: Date): string => `${at.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
/** A price as the exchange writes it: at most eight digits after the point, and never as 1e-7. */
export const priceText = (value: number): string => {
  const text = value.toFixed(8);
  return text.includes('.') ? text.replace(/\.?0+$/, '') : text;
};

/** What the phone and the inbox say: the market and the condition above, the number that turned it round below. */
export function watchMessage(
  alert: WatchingAlert,
  { seen, at, late }: Extract<WatchVerdict, { kind: 'fire' }>,
): { readonly titleKey: string; readonly bodyKey: string; readonly params: Notification['params'] } {
  const { watch } = alert;
  const onClose = watch.on === 'close';
  const how = watch.what.is === 'price' ? 'price' : watch.what.is === 'fact' ? 'fact' : onClose ? 'closed' : 'touched';
  // A condition that holds has no number that would say anything.
  const body = comesTrue(watch) ? `true_${how}` : how === 'price' && onClose ? 'price_closed' : how;
  return {
    titleKey: 'notify.alert.watch.crossed.title',
    bodyKey: `notify.alert.watch.crossed.${body}${late ? '.late' : ''}${alert.message ? '.note' : ''}.body`,
    params: {
      market: coinName(alert.marketId),
      condition: conditionWords(watch),
      frame: watch.frame === null ? '' : FRAMES[watch.frame],
      // Beside a level that reads as typed, a rounded price could stand on its wrong side.
      reading: watch.what.is === 'price' ? levelWords(watch.what, priceText(seen.what)) : valueWords(watch.what, seen.what),
      other: watch.than.is === 'level' ? 'The level' : upper(sideName(watch.than)),
      than: watch.than.is === 'level' ? levelWords(watch.what, watch.than.value) : valueWords(watch.what, seen.than),
      markPrice: priceText(seen.price),
      firedAt: utc(at),
      alertId: alert.id,
      ...(alert.message ? { message: alert.message } : {}),
    },
  };
}
