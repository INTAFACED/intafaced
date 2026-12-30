import { useEffect, useEffectEvent, useMemo, useRef } from 'react';
import { modeIn } from '../../base/free-in';
import type { Dec, Draft, Live, Market, MarketId, Plug, Said, Setting } from '../../plug';
import { useFeed, usePlug, val } from './core';

/** What somebody picked in a market. A field that is not there was never picked. */
export type Picked = Partial<Setting>;
type All = Readonly<Record<MarketId, Picked>>;
type Kept = Live<All> & { set(next: All): void };

/** One memory for every ticket on the desk: what is picked in one stands in the other, and is there again after a look at another market. */
const stores = new WeakMap<Plug, Kept>();
function inThisPage(): Kept {
  let now = { is: 'known', value: {} as All, at: 0 } as const;
  const watchers = new Set<() => void>();
  return {
    read: () => now,
    watch(run) {
      watchers.add(run);
      return () => void watchers.delete(run);
    },
    set(value) {
      now = { ...now, value };
      for (const run of watchers) run();
    },
  };
}
function storeOf(p: Plug): Kept {
  const known = stores.get(p);
  if (known) return known;
  const made = p.kept?.<All>('order-margins', {}) ?? inThisPage();
  stores.set(p, made);
  return made;
}
const whole = (v: Dec | undefined): v is Dec => typeof v === 'string' && /^[1-9]\d{0,3}$/.test(v);

const read = (one: Picked | undefined) => {
  const mode = one?.marginMode;
  return {
    leverage: whole(one?.leverage) ? one.leverage : null,
    marginMode: mode === 'cross' || mode === 'isolated' ? mode : null,
  };
};
/** The leverage of a new trade on the desk: the one picked in its market, else the person's default, and never more than the market takes. */
export const newLeverage = (m: Market, picked: Dec | null, usual: Dec): Dec =>
  String(Math.min(Number(picked ?? usual), m.maxLeverage ?? 1));

/**
 * A line in Search that opens a trade takes the leverage and the margin of the desk's ticket for that market. What the words name stays, and an open
 * trade keeps its own.
 */
export function asTicket(p: Plug, said: Said, usual: Dec): Said {
  const { draft } = said;
  if (draft?.do !== 'open' && draft?.do !== 'ladder') return said;
  const m = val(p.markets.read())?.find((one) => one.id === draft.market);
  if (m?.kind !== 'perp' || val(p.positions.read())?.some((one) => one.market === m.id)) return said;
  if (draft.leverage === undefined && m.unread?.includes('maxLeverage'))
    return {
      ...said,
      problems: [...said.problems, { field: 'leverage', words: 'Waiting for market rules.', weight: 'stops', reading: true }],
    };
  const picked = read(val(storeOf(p).read())?.[m.id]),
    marginMode = draft.marginMode ?? modeIn(m, undefined, picked.marginMode);
  return {
    ...said,
    draft: { ...draft, leverage: draft.leverage ?? newLeverage(m, picked.leverage, usual), ...(marginMode ? { marginMode } : {}) },
  };
}

/** The leverage and the margin this person picked in a market, and the way to pick others. `null` takes a pick back. */
export function useMargins(market: MarketId) {
  const store = storeOf(usePlug()),
    one = val(useFeed(store))?.[market];
  return useMemo(() => {
    return {
      ...read(one),
      pick: (next: { leverage?: Dec; marginMode?: Setting['marginMode'] | null }) => pickIn(store, market, next),
    };
  }, [store, market, one]);
}
function pickIn(store: Kept, market: MarketId, { leverage, marginMode }: { leverage?: Dec; marginMode?: Setting['marginMode'] | null }) {
  const all = val(store.read()) ?? {},
    { marginMode: was, ...rest } = all[market] ?? {},
    mode = marginMode === undefined ? was : marginMode;
  store.set({ ...all, [market]: { ...rest, ...(leverage ? { leverage } : {}), ...(mode ? { marginMode: mode } : {}) } });
}
/** A leverage that went through is what they want there from now on, wherever on the desk it was asked for. */
export function useAcceptedMargins(accepted: Draft | null) {
  const store = storeOf(usePlug()),
    applied = useRef<Draft | null>(null);
  const take = useEffectEvent(() => {
    if (accepted && accepted !== applied.current) {
      applied.current = accepted;
      if (accepted.do === 'leverage') pickIn(store, accepted.market, accepted);
    }
  });
  useEffect(() => take(), [accepted]);
}
