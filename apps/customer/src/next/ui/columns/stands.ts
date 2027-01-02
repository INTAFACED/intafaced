/**
 * What a receipt may still say, from what the exchange lists now. An answer says that a change was accepted, and nothing about what stands a moment later:
 * another device may have closed the trade meanwhile, and its stop went with it. So a receipt that says "stands", "is open" or "waits" asks here first, and
 * says something else as soon as the list does. The same on the Mac and the phone.
 */
import { useRef, useState } from 'react';
import { cmp } from '../../base/dec.ts';
import { heldIn, type Held } from '../../base/held.ts';
import { useLive } from '../../base/use-live.ts';
import type { Draft, Known, Live, MarketId, Outcome, Side } from '../../plug.ts';
import { useKnown, usePlug } from './kit.tsx';
import { useOn } from './kept.ts';
import { trades } from './landed.ts';
import { becameOf, type Became, type Made } from './made.ts';
import { baseOf } from './trail.ts';

export interface Now {
  /** Another heading than that of the press. Null: that one still holds. */
  title: string | null;
  /** What happened since, in the place of what the press said. */
  words: string | null;
  /** What was asked for isn't there. */
  warn: boolean;
  /** All of it was read after the press and stands as it left it. Only then may a receipt say that nothing else needs anybody. */
  stands: boolean;
  /** The lists are still coming in, so nothing is said yet about what protects the trade now. */
  reads: boolean;
}
export interface Seen {
  b: string;
  /** A coin they own, and no trade. */ coin: boolean;
  /** Read after the press, and not old. */ read: boolean;
  /**
   * Long enough after the press that a list without it can't be one from just before it. For a stop and a target: long enough without it, because the
   * exchange's list of orders loses them a moment before its list of trades says that the trade has ended.
   */
  settled: boolean;
  /** The trade or the coin in that market now. */ held: Held | null;
  /** It was there after the press, or its end is in the list of trades. Without that nobody says it is closed: it may not be in the list yet. */ ended: boolean;
  became: Became | null;
  /** The side that the press left open. Null: none, or not known. */ side: Side | null;
  filled: boolean;
  /** An order of the press waits. Null: not known. */ rests: boolean | null;
  /** The exchange's record says itself what became of it. */ told: boolean;
  /** The orders that the press set. */ set: readonly string[];
}
const HOLDS: Now = { title: null, words: null, warn: false, stands: true, reads: false },
  /** Nothing false in what the press said, and nothing that can be promised. */ OPEN: Now = { ...HOLDS, stands: false };

/** Where the exchange lists something else than what was asked for. */
function otherwise({ stop, target }: Pick<Extract<Draft, { do: 'protect' }>, 'stop' | 'target'>, held: Held) {
  const asked = { stop, target },
    ends = (['stop', 'target'] as const).filter((x) => asked[x] !== 'keep');
  return { gone: ends.filter((x) => asked[x] !== 'none' && !held[x]), left: ends.filter((x) => asked[x] === 'none' && held[x]) };
}
function guards({ stop, target }: Extract<Draft, { do: 'protect' }>, { b, coin, read, settled, held, set }: Seen): Now {
  const accepted: Now = { ...OPEN, title: 'Your change was accepted', reads: true };
  if (!read) return accepted;
  if (!held)
    return coin
      ? { ...OPEN, title: `No ${b} is left here`, words: 'It was sold or moved, so its stop loss has nothing left to sell.' }
      : { ...OPEN, title: `${b} is closed`, words: 'The trade has ended, and its protection with it.' };
  if (held.read !== 'known') return accepted;
  // It did what it was set for. The exchange sells whole steps, so a crumb of the coin often stays listed, without a stop.
  if (held.sold?.orders.some((id) => set.includes(id)))
    return {
      ...OPEN,
      title: 'Your stop loss sold',
      // The balance may be from just before the sale, so what is left is named only once it has lasted.
      words: !held.sold.rest
        ? `The ${b} left here is too little to sell.`
        : settled
          ? `The ${b} still here has no stop loss.`
          : 'Its price was reached.',
      warn: held.sold.rest && settled,
    };
  const { gone, left } = otherwise({ stop, target }, held);
  if ((gone.length || left.length) && !settled) return accepted;
  if (gone.length)
    return {
      title: `Your ${gone.join(' and your ')} ${gone.length > 1 ? 'aren’t' : 'isn’t'} there`,
      words: `The change was accepted, and now no ${gone.join(' and no ')} is listed. Look at ${b} before you leave it alone.`,
      warn: true,
      stands: false,
      reads: false,
    };
  return left.length
    ? {
        ...HOLDS,
        title: `A ${left.join(' and a ')} still ${left.length > 1 ? 'stand' : 'stands'}`,
        words: 'The change was accepted, and this is listed now.',
      }
    : HOLDS;
}
export function standsNow(draft: Draft, now: Seen): Now {
  // A schedule never rests on the exchange. Its absence there says nothing about its next piece.
  if (draft.do === 'open' && draft.spread)
    return {
      ...OPEN,
      title: 'Spread order received',
      words:
        draft.stop === 'none'
          ? 'Follow fills or stop the rest on Home or in Open orders. No stop covers new fills automatically.'
          : 'Follow fills or stop the rest on Home or in Open orders. Stopping the spread keeps the stop on what filled.',
    };
  const { b, read, settled, held, ended, became, side, filled, rests, told } = now,
    over: Now = { ...OPEN, title: `${b} is closed`, words: 'The trade has ended since.' };
  switch (draft.do) {
    case 'protect':
      return guards(draft, now);
    case 'margin':
    case 'leverage':
      return { ...OPEN, stands: read && !!held };
    case 'change order':
    case 'ladder':
      return { ...OPEN, stands: rests === true };
    case 'open':
    case 'close':
    case 'flip':
      break;
    default:
      return read ? HOLDS : OPEN;
  }
  if (!filled)
    return rests === false && settled && !told
      ? { ...OPEN, title: 'It doesn’t wait any more', words: 'It has filled or was cancelled since.' }
      : { ...OPEN, stands: rests === true };
  if (!trades(draft.market)) return read ? HOLDS : OPEN;
  if (became === 'closed') return { ...OPEN, stands: read && !held };
  if (!read || (!became && !side)) return OPEN;
  if (!held) return ended ? over : OPEN;
  // The other way round it is another trade, opened after this one had ended.
  if (side && held.side !== side) return settled && ended ? { ...over, title: `${b} ${side} is closed` } : OPEN;
  return HOLDS;
}

/** How long a list that was asked for before the exchange had the order may still come in after its answer. */
const SETTLES_MS = 5000;
const NEVER: Live<never> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
/** Read after `then`. The exchange has its own clock, and this computer's may be ahead of it: then any reading that is newer than the first one here counts. */
function useReadSince(live: Live<unknown> | undefined, then: number): boolean {
  const now: Known<unknown> = useLive(live ?? NEVER),
    at = 'at' in now ? now.at : null,
    first = useRef(at);
  return now.is === 'known' && (now.at >= then || first.current === null || now.at > first.current);
}
/**
 * Whether an order rests, by the list of what does. Null: nobody knows. The list is late now and then, and whoever reads that an order is gone sends it
 * again. So it is gone only when the list had it and has it no more, or when it is missing in one that came in long enough after the answer.
 */
function useRests(live: Live<unknown>, read: boolean, heard: number): (here: boolean) => boolean | null {
  const now: Known<unknown> = useLive(live),
    at = 'at' in now ? now.at : null,
    /** When it came in here, by this computer's own clock. Of the first one only the exchange's is known. */ came = useRef({
      at,
      when: at ?? 0,
    }),
    had = useRef(false);
  if (came.current.at !== at) came.current = { at, when: Date.now() };
  return (here) => {
    had.current ||= here;
    if (!read) return null;
    return here || (had.current || came.current.when >= heard + SETTLES_MS ? false : null);
  };
}
/** `since`: when it was sent. `heard`: when its answer came, and on a slow line that is much later. */
export function useStands(draft: Draft, out: Outcome, since: number, made: Made, heard = since): Now {
  const plug = usePlug(),
    market: MarketId | null = 'market' in draft && draft.market ? draft.market : null,
    isTrade = !market || trades(market),
    positions = useKnown(plug.positions),
    owned = useKnown(isTrade ? undefined : plug.owned),
    listed = useReadSince(isTrade ? plug.positions : plug.owned, heard),
    // Whatever needs somebody comes from here, and a list nobody could read has nothing in it.
    judged = useLive(plug.dangers).is === 'known',
    orders = useKnown(plug.orders),
    rests = useRests(plug.orders, useReadSince(plug.orders, heard), heard),
    over = useKnown(isTrade && market ? plug.trades : undefined)?.filter((x) => x.market === market && x.closedAt >= since) ?? [],
    [settled, settle] = useState(() => Date.now() - heard > SETTLES_MS),
    /** The side that was there after the press. */ had = useRef<Side | null>(null);
  useOn([heard], () => {
    const t = setTimeout(() => settle(true), Math.max(0, heard + SETTLES_MS - Date.now()));
    return () => clearTimeout(t);
  });
  const held = market ? heldIn(market, { positions, owned }) : null,
    other = draft.do === 'protect' && held ? otherwise(draft, held) : null,
    differs = !!other && other.gone.length + other.left.length > 0,
    [lasts, last] = useState(false);
  useOn([differs], () => {
    if (!differs) return;
    const t = setTimeout(() => last(true), SETTLES_MS);
    return () => {
      clearTimeout(t);
      last(false);
    };
  });
  if (out.result !== 'accepted') return OPEN;
  const r = made.record,
    filled = cmp(r?.size ?? out.filled, '0') > 0,
    became =
      isTrade && filled
        ? becameOf(
            draft,
            out,
            r,
            positions?.find((x) => x.market === market),
          )
        : null,
    /** Both orders of a turn go the same way as the trade that it leaves. */ side: Side | null =
      draft.do === 'open' && became === 'open' ? draft.side : draft.do === 'flip' && r ? (r.side === 'buy' ? 'long' : 'short') : null,
    /** The orders of this press that may wait. */ mine =
      draft.do === 'change order'
        ? [draft.orderId, ...out.orders]
        : draft.do === 'open' || draft.do === 'close' || draft.do === 'ladder'
          ? out.orders
          : [],
    ids = new Set(mine.map((x) => x.toLowerCase())),
    here = (orders ?? []).some((x) => ids.has(x.id.toLowerCase()) && x.role !== 'stop' && x.role !== 'target' && !x.waitsFor);
  if (held) had.current = held.side;
  const now = standsNow(draft, {
    b: market ? baseOf(plug, market) : '',
    coin: !isTrade,
    read: listed,
    settled: draft.do === 'protect' ? lasts : settled,
    held,
    // What a turn closed is the other side of what it opened.
    ended: side ? had.current === side || over.some((x) => x.side === side) : had.current !== null || over.length > 0,
    became,
    side,
    filled,
    rests: rests(here) ?? (r?.state === 'waits' ? true : null),
    told: !!r?.state && r.state !== 'waits',
    set: out.orders,
  });
  return judged ? now : { ...now, stands: false };
}
