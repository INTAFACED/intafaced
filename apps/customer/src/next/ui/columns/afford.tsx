/** "Can I afford this?" in one sentence, for every review of a trade that opens. `base/afford.ts` writes it; here it is read and kept fresh. */
import { useSyncExternalStore, type JSX } from 'react';
import { afford, type Afford } from '../../base/afford.ts';
import { ratesEach, wholeOf } from '../../base/aside.ts';
import { borrowedNow } from '../../base/borrowed.ts';
import { shownOpenSums } from '../../base/dollars.ts';
import { positionsWithExits } from '../../base/held.ts';
import { billsForReview } from '../../base/payday-bills.ts';
import { useLive } from '../../base/use-live.ts';
import { cover, veil } from '../../base/veil.ts';
import type { Known, Live, Draft, MarketId, Plug, Preview } from '../../plug.ts';
import type { OrderDanger } from './danger.tsx';
import { useStill } from './kept.ts';

/** Asked for nothing, it says so at once. */
const NONE: Known<never> = { is: 'unknown', why: '' };
const NOTHING: Live<never> = { read: () => NONE, watch: () => () => {} };
const fresh = <T,>(k: Known<T>): T | null => (k.is === 'known' ? k.value : null);

/**
 * `v`: the figures that stand beside it, so that both say the same loss. `still`: it is being sent, and nothing changes under the hand. Null as long as
 * anything is still on its way, where it opens nothing, and where somebody looks at an account that isn't theirs. `told`: the warning beside it already
 * names the bill that falls short.
 */
export function useAfford(plug: Plug, draft: Draft, v?: Preview | null, still = false, told = false): Afford | null {
  const opens = (draft.do === 'open' || draft.do === 'ladder') && plug.replayAt === undefined && !borrowedNow(plug),
    of = <T,>(one: Live<T> | undefined): Live<T> => (opens && one ? one : NOTHING),
    positions = useLive(of(plug.positions)),
    dangers = useLive(of(plug.dangers)),
    account = useLive(of(plug.account)),
    spend = useLive(of(plug.spend?.now)),
    own = useLive(of(plug.bills)),
    plan = useLive(of(plug.payPlan)),
    // What the bills are held against reads these two, as `useDanger` does.
    places = useLive(of(plug.money?.places)),
    gaps = useLive(of(plug.money?.gaps));
  useLive(of(plug.previewChanges));
  // A coin that is bought to own can cost what is paid for it, and takes no stop loss.
  const list = useLive(of(plug.markets)),
    coin = 'market' in draft && list.is === 'known' && list.value.find((m) => m.id === draft.market)?.kind === 'spot';
  const read = (): Afford | null => {
    // Without an account of their own there is no money of theirs to speak of.
    if (!opens || coin || !plug.spend || (spend.is === 'known' && spend.value === null)) return null;
    if ([list, positions, dangers, account, spend, own, plan, places, gaps].some((x) => x.is === 'loading')) return null;
    const now = Date.now(),
      worth = fresh(account),
      // A review's own figures come without what the order does to the rest: that is the reading the warning beside it has too.
      whole = v?.impact ? v : plug.preview(draft);
    return afford({
      draft,
      preview: v ?? whole,
      positions: positions.is === 'known' ? positionsWithExits(positions) : null,
      dangers: fresh(dangers)?.filter((d) => !d.draft) ?? null,
      equity: worth ? wholeOf(worth).equity : null,
      spend: fresh(spend),
      rates: ratesEach(worth, positions.is === 'known' ? positions.value : []),
      // A plan that can't be read may hold a bill that nobody sees here.
      bills: plug.bills ? (plug.payPlan && plan.is !== 'known' ? null : fresh(plug.payPlan ? billsForReview(own, plan, now) : own)) : [],
      impact: whole.impact ?? null,
      free: { availableAfter: shownOpenSums(whole).freeAfter, exactAfterFree: whole.after?.free ?? null },
      told,
      name: (m) => nameOf(plug, m),
      now,
    });
  };
  return useStill(still ? null : read(), still);
}
const nameOf = (plug: Plug, id: MarketId): string => {
  const all = plug.markets.read();
  return ('value' in all ? all.value.find((m) => m.id === id)?.base : undefined) ?? id;
};

export function Affords({
  plug,
  draft,
  v,
  still,
  beside,
  only,
  className = '',
}: {
  plug: Plug;
  draft: Draft;
  v?: Preview | null | undefined;
  still?: boolean;
  /** The warning on the same screen, where there is one. */
  beside?: OrderDanger | null;
  /** A first order says its loss in a sentence of its own: there this stands in view only if it warns, and `quiet` is the rest of it, under All figures. */
  only?: 'warning' | 'quiet' | undefined;
  className?: string;
}): JSX.Element | null {
  const a = useAfford(plug, draft, v, still, !!beside?.bill),
    hidden = useSyncExternalStore(veil.watch, veil.on);
  return a && (!only || a.short === (only === 'warning')) ? (
    <p className={`${className}${a.short ? ' warn' : ''}`}>{hidden ? cover(a.words) : a.words}</p>
  ) : null;
}
