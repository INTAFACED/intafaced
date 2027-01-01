/**
 * The moment for "stop to entry": a trade is ahead by as much as it put at risk, and its stop would still end it at a loss. Every screen asks here, so that
 * all of them offer the same trade. Nothing is sent: a press opens the review, which says what the new stop keeps.
 */
import { useMemo, useRef } from 'react';
import type { Dec, Draft, Live, MarketId, Plug, Position } from '../plug.ts';
import { coverOf, several } from './cover.ts';
import { cmp, sub } from './dec.ts';
import { still } from './known.ts';
import { useLive } from './use-live.ts';

export const TO_ENTRY = 'Stop loss to entry';
type Trade = Pick<
  Position,
  'market' | 'side' | 'size' | 'entry' | 'mark' | 'openedAt' | 'stop' | 'guards' | 'guardsRead' | 'guardsCome' | 'fired' | 'breakEven'
>;

/** One trade, as long as its stop stands where it does: a new trade in the same market, or a stop somebody moved, is another moment. */
const nameOf = (p: Trade): string => `${p.market}@${p.openedAt}@${p.stop?.trigger}`;

/**
 * The price the new stop gets, as `evenOf` (`live/orders/rules.ts`) chooses it: the entry, or break-even where that lies further on. What a trade took at a
 * profit before can put its break-even behind the entry; the stop goes to the entry all the same.
 */
export function entryStop({ side, entry, breakEven }: Pick<Trade, 'side' | 'entry' | 'breakEven'>): Dec | null {
  return breakEven ? (cmp(breakEven, entry) * (side === 'long' ? 1 : -1) > 0 ? breakEven : entry) : null;
}
/**
 * Whether the stop can go to the entry now and would end the trade better there: it stands on the losing side for all of it, by itself and at one price, and the
 * price has passed the entry with its fees. What isn't read, or follows the price already, is never offered.
 */
export function canGoToEntry(p: Trade): boolean {
  if (p.guardsRead !== 'known' || p.guardsCome || p.fired || coverOf(p).is !== 'whole' || p.stop?.trail || several(p)) return false;
  const at = entryStop(p),
    stop = p.stop!.trigger,
    way = p.side === 'long' ? 1 : -1;
  return !!at && cmp(stop, p.entry) * way < 0 && cmp(at, p.mark) * way < 0;
}
/** Ahead by what it risked: the price is as far past the entry as the stop is behind it. */
export function aheadByItsRisk({ side, entry, mark, stop }: Trade): boolean {
  const long = side === 'long',
    gone = long ? sub(mark, entry) : sub(entry, mark),
    risked = stop ? (long ? sub(entry, stop.trigger) : sub(stop.trigger, entry)) : null;
  return risked !== null && cmp(risked, '0') > 0 && cmp(gone, risked) >= 0;
}

export interface EntryOffer {
  readonly market: MarketId;
  /** Where the new stop goes: the trade ends there without a loss, its fees included. */
  readonly at: Dec;
  readonly draft: Extract<Draft, { do: 'protect' }>;
  /** "Leave it": nothing is said of this trade again as long as its stop stands there. */
  leave(): void;
}

/** What a screen has seen get there. It stays offered when the price comes back a little, so that no line comes and goes with every tick. */
const reached = new WeakMap<Plug, Set<string>>();
type Left = Live<readonly string[]> & { set(next: readonly string[]): void };
const lefts = new WeakMap<Plug, Left>();
function leftOf(plug: Plug): Left {
  let left = lefts.get(plug);
  if (!left) lefts.set(plug, (left = plug.kept?.<readonly string[]>('entry-left', []) ?? here()));
  return left;
}
/** Where nothing is kept it holds for as long as the page is open. */
function here(): Left {
  let now: readonly string[] = [];
  const on = new Set<() => void>();
  let said = still<readonly string[]>({ is: 'known', value: now, at: 0 }).read();
  return {
    read: () => said,
    watch: (f) => {
      on.add(f);
      return () => void on.delete(f);
    },
    set: (next) => {
      now = next;
      said = { is: 'known', value: now, at: 0 };
      on.forEach((f) => f());
    },
  };
}
const KEEPS = 20;

/** At most one, the trade whose stop costs the most from here. It stays the same one as long as it holds. Null: nothing to offer, or not read. */
export function useEntryOffer(plug: Plug, positions: readonly Trade[] | null | undefined): EntryOffer | null {
  const store = leftOf(plug),
    left = useLive(store),
    last = useRef<string | null>(null),
    seen = useMemo(() => {
      let has = reached.get(plug);
      if (!has) reached.set(plug, (has = new Set()));
      return has;
    }, [plug]);
  // Until it is known what they left alone, nothing is offered a second time.
  if (!positions || !('value' in left) || plug.mode === 'watching' || plug.borrowed || plug.replayAt !== undefined) return null;
  const fit = positions.filter((p) => {
    if (!canGoToEntry(p) || left.value.includes(nameOf(p))) return false;
    if (aheadByItsRisk(p)) seen.add(nameOf(p));
    return seen.has(nameOf(p));
  });
  const costs = (p: Trade): Dec => p.stop?.ahead ?? p.stop?.result ?? '0',
    one = fit.find((p) => nameOf(p) === last.current) ?? [...fit].sort((a, b) => cmp(costs(a), costs(b)))[0];
  last.current = one ? nameOf(one) : null;
  if (!one) return null;
  const name = nameOf(one);
  return {
    market: one.market,
    at: entryStop(one)!,
    draft: { do: 'protect', market: one.market, stop: 'entry', target: 'keep' },
    leave: () => store.set([name, ...left.value.filter((x) => x !== name)].slice(0, KEEPS)),
  };
}
