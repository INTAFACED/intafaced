/** What a press made, from the exchange's own record of its orders: the same on the Mac, on the phone and after a reload. */
import { nearest } from '../../base/cents.ts';
import { add, cmp, isZero, mul, sign, sub } from '../../base/dec.ts';
import { sizeAfterFill } from '../../base/fill-words.ts';
import type { Dec, Draft, MarketId, OrderRecord, Outcome, Position, Time, Trade } from '../../plug.ts';
import type { Message } from '../../plug/markets.ts';
import { booked, digitsOf } from './cents-of.ts';
import { useKnown, usePlug } from './kit.tsx';
import { cash, many } from './figure.ts';

export interface Made {
  /** The order itself. Null: none, several, or not read yet (`reads`). */
  record: OrderRecord | null;
  /** The exchange's list doesn't have it yet. */
  reads: boolean;
  /** What it brought, its fees paid: of the whole trade when it ended one, else of this part. Null: it isn't known yet, or it closed nothing. */
  amount: Dec | null;
  /** `amount` says what the whole trade made. */
  whole: boolean;
  /** What this order alone made, where the whole trade made something else. */
  alone: Dec | null;
  /** When the last of it filled. */
  at: Time | null;
}
const NONE: Made = { record: null, reads: false, amount: null, whole: false, alone: null, at: null };

const ENDS = ['closed', 'turned'],
  CLOSES = ['made smaller', ...ENDS];
/** It took something away from a trade that was open, so what that made is its figure. */
export const closed = (r: OrderRecord): boolean => r.did !== null && CLOSES.includes(r.did);

/**
 * What was left after `r` made a trade smaller has closed since. Only the same list of the exchange says so: an order that began to fill later and ended
 * a trade in this market. Whatever is open there now is then another trade. One that began before `r` may have ended the trade before this one.
 */
export const closedSince = (r: OrderRecord | null, records: readonly OrderRecord[] | null): boolean =>
  r?.did === 'made smaller' &&
  !!records?.some((x) => x.id !== r.id && x.market === r.market && x.did !== null && ENDS.includes(x.did) && x.from > r.at);

export function madeOf(r: OrderRecord): Made {
  const ended = r.did !== null && ENDS.includes(r.did),
    // Until the whole trade is read its last part alone would look like all of it.
    reads = ended && r.whole === undefined,
    whole = r.whole ?? null;
  return {
    record: r,
    reads: false,
    amount: reads ? null : (whole ?? r.brings),
    whole: whole !== null,
    alone: whole !== null && r.brings !== null && cmp(r.brings, whole) !== 0 ? r.brings : null,
    at: r.did ? r.at : null,
  };
}
export function madeBy(records: readonly OrderRecord[] | null, out: Outcome): Made {
  if (out.result !== 'accepted') return NONE;
  const ids = new Set(out.orders.map((id) => id.toLowerCase())),
    mine = (records ?? []).filter((x) => ids.has(x.id.toLowerCase())),
    // The stop and the target that went out with an order are orders of their own, and say nothing about it.
    main = mine.length > 1 ? mine.filter((x) => !(x.asked?.trigger && x.asked.closesOnly)) : mine,
    one = main[0];
  // Where several orders of one press filled, none of them says what the press did.
  if (main.length > 1) return NONE;
  // The list of the exchange can run a moment behind its answer, and a part of an order says nothing about the whole of it.
  return one && cmp(one.size, out.filled) >= 0 ? madeOf(one) : { ...NONE, reads: true };
}
/** Watched only where a press in one market left something to tell: one for several markets has a sum of its own. */
export function useMade(draft: Draft, out: Outcome): Made {
  const plug = usePlug(),
    tells = (draft.do === 'open' || draft.do === 'close' || draft.do === 'flip') && out.result === 'accepted' && out.orders.length > 0,
    all = useKnown(tells ? plug.records : undefined);
  return tells && plug.records ? madeBy(all, out) : NONE;
}
/** The order that a line in what happened belongs to. */
export function useRecordOf(line: string): Made | null {
  const r = useKnown(usePlug().records)?.find((x) => x.fills.includes(line));
  return r ? madeOf(r) : null;
}
/** What an order that filled did to a trade. */
export type Became = 'open' | 'smaller' | 'closed';
/**
 * Said by the exchange's record of the order, or by what the engine read right after it. A trade that isn't in the list yet is not known yet and never
 * closed: that list may be from before the order. Null: nobody knows it yet.
 */
export function becameOf(draft: Draft, out: Outcome, r: OrderRecord | null, p: Position | undefined): Became | null {
  if (r?.did) return r.did === 'closed' ? 'closed' : r.did === 'made smaller' ? 'smaller' : 'open';
  if (out.result !== 'accepted' || (draft.do !== 'open' && draft.do !== 'close')) return null;
  const { left } = out;
  if (left === null) return 'closed';
  if (draft.do === 'close') return left ? 'smaller' : null;
  if (left) return left.side === draft.side ? 'open' : 'smaller';
  return !draft.closesOnly && p?.side === draft.side ? 'open' : null;
}
/** The heading over it. */
export const becameWords = (became: Became | null, b: string, side: string): string =>
  became === 'closed'
    ? `${b} is closed`
    : became === 'smaller'
      ? `${b} position reduced`
      : became === 'open'
        ? `${b} ${side} is open`
        : 'Your order filled';
/**
 * The heading after a trade was turned around, `clear` when everything of it went through. Both its orders go the same way, so the exchange's record of
 * either says which side was to open. Whether it did open says only that record: a stop that was turned down leaves a part undone over a side that is open.
 */
export function turnedWords(became: Became | null, b: string, clear: boolean, r: OrderRecord | null): string {
  const side = r?.side === 'buy' ? 'long' : 'short';
  if (became === 'closed' || became === 'smaller') return `${becameWords(became, b, '')}, the ${side} didn’t open`;
  if (r && (clear || became === 'open')) return `${b} ${side} is open`;
  return clear ? `${b} position reversed` : 'Not all of it is done';
}
/** What the side made that a turn closed, its fees and funding included. Null: nothing was turned, or it isn't read yet. */
export function useTurned(draft: Draft, since: number | undefined): Trade | null {
  const plug = usePlug(),
    market = draft.do === 'flip' ? draft.market : null,
    all = useKnown(market ? plug.trades : undefined);
  return (since !== undefined && all?.find((x) => x.market === market && x.closedAt >= since)) || null;
}
/** An order that rests no longer. */
export function useRecord(id: string | null): Made | null {
  const plug = usePlug(),
    r = useKnown(id ? plug.records : undefined)?.find((x) => x.id === id && x.state !== 'waits');
  return r ? madeOf(r) : null;
}
/** The trade that this order ended: the one its own closing fill belongs to, never another one in the same market. */
export const endedBy = (r: OrderRecord | null, market: MarketId, trades: readonly Trade[] | null | undefined): Trade | undefined =>
  r?.did === 'closed' ? trades?.find((t) => t.market === market && !!t.closingFillId && r.fills.includes(t.closingFillId)) : undefined;
/**
 * Why a trade made what it made, where it ended: what the price brought, and what it cost. Somebody new watched it stand in green "before fees", closed it,
 * and read a loss without a word of why. As written the parts come to the result: costs in cents, and the price takes the
 * rounding. Only where one of them would read as nothing, or as the other way, do they have more digits. Empty: its costs aren't told, or there were none.
 */
export function whyOf(trade: Pick<Trade, 'result' | 'costs'> | undefined): readonly { name: string; value: Dec; says: string }[] {
  if (!trade?.costs) return [];
  const { fees, funding } = trade.costs;
  if (isZero(fees) && isZero(funding)) return [];
  const parts = [
      { name: 'Price move', value: sub(trade.result, add(fees, funding)) },
      { name: 'Fees', value: fees },
      ...(isZero(funding) ? [] : [{ name: 'Funding', value: funding }]),
    ],
    exact = parts.map((x) => x.value),
    [, ...costs] = exact.map((x) => nearest(x)),
    cents = [sub(nearest(trade.result), add('0', ...costs)), ...costs],
    least = digitsOf(exact, trade.result);
  return cents.every((x, i) => sign(x) === sign(exact[i]!))
    ? parts.map((x, i) => ({ ...x, says: cash(cents[i]!, true) }))
    : parts.map((x) => ({ ...x, says: booked(x.value, true, least) }));
}
/** How long after a fill its notice may come. */
const TOLD_MS = 15 * 60_000;
/**
 * What a notice says that a close made: what the whole trade made as soon as the exchange's record of its order is read, the same figure as its receipt
 * and its line in Activity. Until then what this order alone made, and it says so.
 */
export function noticeWords(m: Message, records: readonly OrderRecord[] | null, open?: Position | null): string {
  const c = m.closes;
  if (!c) return m.words;
  const ids = new Set(m.fills?.map(({ id }) => id)),
    near = (records ?? []).filter(
      (r) =>
        r.market === m.market &&
        r.side === c.side &&
        closed(r) &&
        cmp(r.size, c.size) === 0 &&
        // An older notice doesn't name its fills. Then the same size at about the same time is its order.
        (ids.size ? r.fills.some((id) => ids.has(id)) : r.at <= m.at + 5000 && r.at > m.at - TOLD_MS),
    ),
    made = near.length === 1 ? madeOf(near[0]!) : NONE,
    what = !made.amount
      ? `Realized PnL ${cash(c.net, true)} after closing fees.`
      : made.whole
        ? `Net PnL ${cash(made.amount, true)} after fees and funding${made.alone ? `. Final close ${cash(made.alone, true)} after closing fees` : ''}.`
        : `Realized PnL ${cash(made.amount, true)} after closing fees.`;
  return `${c.said} ${what} ${leftWords(c, m.market, open)}`;
}
/**
 * What was left of the trade, in the past: a notice is read long after, when the trade may be gone. Only of the trade that stands there now, with
 * exactly this left, it says so as of now: `open`.
 */
function leftWords(c: NonNullable<Message['closes']>, market: string | null, open: Position | null | undefined): string {
  if (cmp(c.open, '0') === 0) return sizeAfterFill(null);
  const left = `${many(c.open, 8)}${market ? ` ${market.replace(/^.*:/, '').replace(/-PERP$|[-/].*$/, '')}` : ''}`,
    stands = open && open.market === market && (open.side === 'long') === (c.side === 'sell') && cmp(open.size, c.open) === 0;
  return stands ? `${left} is open now.` : sizeAfterFill(left);
}
/** What it was worth. */
export const worthOf = (size: Dec, price: Dec | null | undefined): Dec | null =>
  price && cmp(size, '0') > 0 ? mul(price, size, 'half-up') : null;
/** What the figure of a close counts, in the few words that stand under it. */
export const countsWords = (made: Made): string => (made.whole ? 'Net PnL' : 'Realized PnL · net of closing fee');
