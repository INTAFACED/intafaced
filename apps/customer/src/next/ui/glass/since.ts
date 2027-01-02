/**
 * What became of everything since a moment, coins first: one sum, and what it is made of. The parts always add up to it. The card on Home, the page
 * behind it and the answer to "why am I down today" all ask here, so they never say two things.
 */
import { nearest } from '../../base/cents.ts';
import { add, sub, toPixel } from '../../base/dec.ts';
import { NOT_YET, someRead } from '../../base/known.ts';
import { exactGain, madeSince, missedIn, missedWords, sinceWords } from '../../base/made.ts';
import { countedIn } from '../../base/total.ts';
import { useLive } from '../../base/use-live.ts';
import type { Change, CoinChange, Dec, Holding, Known, Live, MarketId, Plug, Range } from '../../plug.ts';
import { hour, marketsBy, seenOf, useKnown, usePlug } from '../columns/kit.tsx';
import { sinceWhen } from '../columns/rest.tsx';
import { known } from '../columns/trail.ts';
import { notYet } from './reach.ts';

const DAY = 86_400_000,
  SPANS = [
    ['1D', DAY],
    ['1W', 7 * DAY],
    ['1M', 30 * DAY],
    ['3M', 91 * DAY],
    ['1Y', 365 * DAY],
  ] as const satisfies readonly (readonly [Range, number])[];
/** One coin, wherever it lies. `made`: in whole cents, the fees of its own trades inside. `share`: how far that is, "0.031" is +3.1 %. */
interface Moved {
  asset: string;
  name: string;
  made: Dec;
  share: number | null;
}
export interface Became {
  /** In whole cents, like every part of it. */
  made: Dec;
  /** Nothing moved at all, not even by a part of a cent. */
  still: boolean;
  /** Coins, the largest change first. */
  each: readonly Moved[];
  /** The coins they own, the largest first, where nobody can tell what each did. */
  unread: readonly { asset: string; name: string }[];
  coins: Dec;
  /** Trades with their funding and fees, and what moving money cost: all that isn’t a coin. */
  trades: Dec;
  /** Money that came in or went out since then. It is no gain and no loss. */
  put: Dec;
}
export const spanFrom = (from: number): Range => (SPANS.find(([, ms]) => Date.now() - from <= ms) ?? SPANS.at(-1)!)[0];
const sum = (all: readonly Dec[]): Dec => all.reduce((a, b) => add(a, b), '0'),
  zero = (v: Dec): boolean => !Number(v);

/**
 * What changed ends at another sum than the one that stands now, because a trade ended since, say, or it begins only after a trade. Then none of its
 * figures is of now, as beside the total.
 */
export const isBefore = (change: Known<Change> | undefined, total: Dec | null | undefined): boolean =>
  (change?.is === 'old' || change?.is === 'known') && madeSince(change, total) === null && !isBlank(change);
/** Nobody will know what they made in that time, because a trade came before anything that is known. Its figures may not be shown. */
const isBlank = (change: Known<Change>): boolean => 'value' in change && missedIn(change.value)?.from === null;
/**
 * The open wallet was never connected for trading: what its trading account made is in no sum, in one sentence. Null: it is connected. Finding nothing in
 * the rest is no zero then (`unreadOf`), so a sum of nothing isn't known. What the rest did make stays, and this sentence stands with it.
 */
const unconnectedIn = (plug: Plug): string | null => {
  const gap = someRead(plug.money?.gaps.read()).find((one) => one.unconnected);
  return gap ? `${gap.words}.` : null;
};
const LIES: Partial<Record<Holding['where'], string>> = {
  wallet: 'your wallet',
  orders: 'your wallet for orders',
  protected: 'your protected money',
};
/** The coins that lie there since a moment nobody knows: what their price did is in no sum of what was made. Null: there are none, or no coin can be told by itself. */
export function sinceUnknown(all: Change | null | undefined, holdings: Plug['holdings']): string | null {
  if (!all?.by) return null;
  // one of which a part went out again stands there with nothing made
  const isIn = (h: Holding): boolean =>
      all.by!.some((x) => x.where === h.where && x.asset === h.asset && (h.day !== null || !zero(nearest(x.exact)))),
    out = countedIn(known(holdings.read()) ?? []).filter((h) => LIES[h.where] && h.asset !== 'USDC' && Number(h.value) && !isIn(h)),
    names = [...new Set(out.map((h) => h.name ?? h.asset))],
    places = [...new Set(out.map((h) => LIES[h.where]!))];
  if (!names.length) return null;
  const list = (of: readonly string[]): string => (of.length > 1 ? `${of.slice(0, -1).join(', ')} and ${of.at(-1)}` : of[0]!);
  return `${list(names)} in ${list(places)} ${names.length > 1 ? 'aren’t' : 'isn’t'} in this sum: since when you have ${names.length > 1 ? 'them' : 'it'} isn’t recorded.`;
}

/** In its answer: from when that is counted, and what isn't in it. Both are null where it holds everything, and while it is being checked. */
export function countedSince(plug: Plug, span: Range, from: number | null): { since: string | null; without: string | null } {
  const all = isChecked(plug, span, from) ? null : known(changeOver(plug, span, from)?.read()),
    missed = missedIn(all);
  return { since: sinceWords(all), without: missed ? missedWords(missed) : (unconnectedIn(plug) ?? sinceUnknown(all, plug.holdings)) };
}
/** `from`: since that moment, or null for the whole span. */
export const changeOver = (plug: Plug, span: Range, from: number | null): Live<Change> | undefined =>
  from === null ? plug.change(span, 'everything') : plug.changeSince?.(from);
/** Whether that is being checked now, for an answer in words. */
export function isChecked(plug: Plug, span: Range, from: number | null): boolean {
  const now = changeOver(plug, span, from)?.read();
  // only an old one is held against the sum of now
  return isBefore(now, now?.is === 'old' ? known(seenOf(plug).account.read())?.everything : null);
}
/** Null: not known, or of another moment than the sum of now. */
export function became(plug: Plug, span: Range, from: number | null): Became | null {
  const now = changeOver(plug, span, from)?.read();
  if (!now || isBlank(now) || isChecked(plug, span, from)) return null;
  const is = becameOf(plug, known(now), plug.holdings, span === '1D' && from === null);
  return is && zero(is.made) && unconnectedIn(plug) ? null : is;
}
/** `day`: it is of the last 24 hours. */
function becameOf(plug: Plug, all: Change | null | undefined, holdings: Plug['holdings'], day: boolean): Became | null {
  if (!all) return null;
  const own = countedIn(known(holdings.read()) ?? []).filter((h) => h.asset !== 'USDC' && Number(h.value)),
    names = new Map(someRead(plug.daily?.assets?.read()).flatMap((a) => (a.name ? [[a.symbol, a.name] as const] : [])));
  for (const h of own) if (h.name) names.set(h.asset, h.name);
  // the line of the day counts what a sale made as well, and beside the coins that are left it says so
  const parted = new Set(day ? own.flatMap((h) => (h.sold ? [h.asset] : [])) : []);
  const exact = exactGain(all),
    made = nearest(exact),
    by = new Map<string, CoinChange[]>();
  for (const x of all.by ?? [])
    if (!zero(x.made) || own.some((h) => h.asset === x.asset && h.day !== null)) by.set(x.asset, [...(by.get(x.asset) ?? []), x]);
  const each = [...by]
      .map(([asset, parts]): Moved => {
        const had = sum(parts.map((x) => x.had));
        return {
          asset,
          name: `${names.get(asset) ?? asset}${parted.has(asset) ? ', part sold' : ''}`,
          made: sum(parts.map((x) => x.made)),
          share: Number(had) > 0 ? toPixel(sum(parts.map((x) => x.exact))) / toPixel(had) : null,
        };
      })
      .sort((a, b) => Math.abs(Number(b.made)) - Math.abs(Number(a.made))),
    coins = all.by ? sum(each.map((x) => x.made)) : nearest(all.coins);
  return {
    made,
    still: zero(exact),
    each,
    unread: all.by
      ? []
      : [...new Set([...own].sort((a, b) => Number(b.value) - Number(a.value)).map((h) => h.asset))].map((asset) => ({
          asset,
          name: names.get(asset) ?? asset,
        })),
    coins,
    trades: sub(made, coins),
    put: nearest(add(all.deposits, all.withdrawals)),
  };
}
/** Whether the line of their trades stands there. One that ended while the sum is checked has its line at once, so nothing moves when the figure comes. */
export const hasTrades = (plug: Plug, b: Became, checking: boolean, did: readonly { market: MarketId | null }[]): boolean =>
  !zero(b.trades) || (checking && did.some((e) => e.market && marketsBy(plug).get(e.market)?.kind === 'perp'));
/** The first few of them, and the others as one line, so that the lines come to the sum. Where no coin can be told by itself, each keeps its line without a figure. */
export function told(
  b: Became,
  most: number,
): {
  each: Became['each'];
  unread: Became['unread'];
  more: number;
  rest: Dec;
  /** What the last line holds. */ name: string;
} {
  const own = b.each.length + b.unread.length,
    n = own - 1 <= most ? own : most,
    each = b.each.slice(0, n),
    unread = b.unread.slice(0, n),
    more = own - each.length - unread.length;
  return {
    each,
    unread,
    more,
    name: b.each.length
      ? `${more} more coin${more > 1 ? 's' : ''}`
      : own === 1
        ? 'Your coin'
        : own
          ? `All ${own} coins together`
          : 'Your coins',
    rest: sub(b.coins, sum(each.map((x) => x.made))),
  };
}

/** When the person came back to this page: what happened after it, they saw, so it isn't told under "Since you left". */
let came = Date.now();
if (typeof document !== 'undefined')
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) came = Date.now();
  });
/** Since they left; for who was never away, the last day. `of`: what it waits for. */
export function useSince(): {
  from: number;
  away: boolean;
  /** Up to when things are told. The last 24 hours go up to now: what somebody just did is in their sum. */ came: number;
  is: Became | null;
  /** `is` ends at another sum than the one of now, and is being checked. */ checking: boolean;
  /** None of its figures may be shown, now or for good. Its lines keep their places. */ blank: boolean;
  /** What isn't in it and never will be, in one sentence. */ without: string | null;
  /** From when that is: the last day that was known, while the newest is read, or the moment it is really counted from. Null: it is of now. */ last:
    string | null;
  /** It can't be known now, and this is the reason, in words. */ why: string | null;
  /** Where no line stands: that nothing changed is said only once what happened was read, too. */ still: string;
  of: Live<Change>;
} {
  const plug = usePlug(),
    events = useLive(plug.events),
    away = useKnown(plug.daily?.away),
    // Bucket the rolling 24h floor to the minute so callers like `plug.money.activity({ from })` keep a stable cache key across renders.
    from = away?.since ?? Math.floor((Date.now() - DAY) / 60_000) * 60_000,
    span = away ? spanFrom(from) : '1D',
    of = (away ? plug.changeSince?.(from) : null) ?? plug.change(span, 'everything'),
    change = useLive(of);
  useKnown(plug.holdings);
  useLive(plug.money?.gaps ?? NOT_YET);
  const checking = isBefore(change, useKnown(seenOf(plug).account)?.everything),
    missed = checking ? null : missedIn(known(change)),
    since = checking ? null : sinceWords(known(change));
  const seen = useLive(plug.seen?.day ?? NOT_YET),
    now = becameOf(plug, known(change), plug.holdings, !away),
    // a day that was known a moment ago doesn't go while the newest is read. What happened since they left was never seen
    kept = !away && !now && change.is !== 'known' && 'value' in seen ? seen : null,
    is = now ?? becameOf(plug, kept?.value, plug.seen?.holdings ?? plug.holdings, true),
    unconnected = checking ? null : unconnectedIn(plug),
    /** Nothing was found, and not everything could be read. */ unsure = !!is && zero(is.made) && unconnected !== null,
    at = kept && (sinceWhen(kept) ?? (change.is === 'unknown' ? hour(kept.at) : null));
  return {
    from,
    away: !!away,
    came: away ? came : Infinity,
    is,
    checking,
    blank: checking || isBlank(change) || unsure,
    without: missed ? missedWords(missed) : checking ? null : (unconnected ?? sinceUnknown(known(change), plug.holdings)),
    last: checking
      ? 'Checking…'
      : unsure
        ? null
        : since
          ? `S${since.slice(1)}`
          : kept && is
            ? at
              ? `As of ${at}`
              : 'Reading the newest…'
            : null,
    still:
      checking || (events.is !== 'known' && events.is !== 'unknown')
        ? 'Checking what changed…'
        : events.is === 'known'
          ? 'Nothing changed.'
          : `${notYet(events.why)}.`,
    why: change.is === 'unknown' ? change.why : !is && change.is === 'known' ? 'Some prices of that time are missing.' : null,
    of,
  };
}
