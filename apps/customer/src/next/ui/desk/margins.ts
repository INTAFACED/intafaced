import { useEffect, useEffectEvent, useMemo, useRef } from 'react';
import { marginStore, pickIn } from '../../base/ticket-terms';
import { readMargin } from '../../base/ticket-begins';
import type { Dec, Draft, MarketId, Setting } from '../../plug';
import { useFeed, usePlug } from './core';

/** The leverage and the margin this person picked in a market, and the way to pick others. `null` takes a pick back. */
export function useMargins(market: MarketId) {
  const store = marginStore(usePlug()),
    saved = useFeed(store),
    one = saved.is === 'known' ? saved.value?.[market] : undefined;
  return useMemo(() => {
    return {
      ...readMargin(one),
      pick: (next: { leverage?: Dec; marginMode?: Setting['marginMode'] | null }) => pickIn(store, market, next),
    };
  }, [store, market, one]);
}
/** A leverage that went through is what they want there from now on, wherever on the desk it was asked for. */
export function useAcceptedMargins(accepted: Draft | null) {
  const store = marginStore(usePlug()),
    applied = useRef<Draft | null>(null);
  const take = useEffectEvent(() => {
    if (accepted && accepted !== applied.current) {
      applied.current = accepted;
      if (accepted.do === 'leverage') pickIn(store, accepted.market, accepted);
    }
  });
  useEffect(() => take(), [accepted]);
}
