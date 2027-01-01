/** Whether a closed trade that lost can be lived again now, and the way there. Every place that shows such a trade asks here, so that all of them offer it alike. */
import { useEffect, useState } from 'react';
import { cmp } from './dec.ts';
import { NOT_YET } from './known.ts';
import { askReplay, replayFrom, type AskedTrade } from './replay-of.ts';
import { useLive } from './use-live.ts';
import type { Dec, Live, Plug, Time } from '../plug.ts';
import type { ReplayOwnOwner } from '../plug/replay.ts';

export const AGAIN = 'What if I’d done it differently?';
export type Lost = AskedTrade & { readonly result: Dec };

/** Null: this trade has nothing to show there, or not yet. A public account somebody only reads has no trades of its own there. */
export function useAgainWith(plug: Plug, trade: Lost | null | undefined, go: () => void): (() => void) | null {
  const own = useLive<ReplayOwnOwner>(plug.replay?.ownOwner ?? (NOT_YET as Live<never>)),
    [, look] = useState(0),
    from = trade ? replayFrom(trade, Date.now()) : null,
    ready = from !== null && from <= Date.now();
  useEffect(() => {
    if (from === null || ready) return;
    const t = setTimeout(() => look((n) => n + 1), from - Date.now() + 1_000);
    return () => clearTimeout(t);
  }, [from, ready]);
  if (!trade || !ready || !plug.replay?.ownAccount || own.is !== 'known' || !own.value.address || plug.mode === 'watching') return null;
  return () => {
    askReplay(trade);
    go();
  };
}

/**
 * The one loss of a time that is worth living again: the largest that ended in it and can still be played. Null: none. A screen that tells what happened
 * while somebody was away, or today, offers this one and no second.
 */
export function worstOf<T extends Lost>(
  trades: readonly T[] | null | undefined,
  from: Time,
  until: Time,
  now: Time = Date.now(),
): T | null {
  return (trades ?? []).reduce<T | null>(
    (worst, one) =>
      one.closedAt > from &&
      one.closedAt <= until &&
      (replayFrom(one, now) ?? Infinity) <= now &&
      (!worst || cmp(one.result, worst.result) < 0)
        ? one
        : worst,
    null,
  );
}

const nameOf = (t: AskedTrade): string => `${t.market}@${t.openedAt}`;
const LIVED = 20;
type Lived = Live<readonly string[]> & { set(next: readonly string[]): void };
const lives = new WeakMap<Plug, Lived>();
/** One for each plug: the desk stays as it was behind Home, and hears there what was lived again from here. */
function livedOf(plug: Plug): Lived | undefined {
  let one = lives.get(plug);
  if (!one && plug.kept) lives.set(plug, (one = plug.kept<readonly string[]>('lived-again', [])));
  return one;
}
/** The same as `useAgainWith`, once: who has lived a loss again isn't asked about it on that screen any more. */
export function useAgainOnce(plug: Plug, trade: Lost | null, go: () => void): (() => void) | null {
  const store = livedOf(plug),
    lived = useLive(store ?? (NOT_YET as Live<never>)),
    had: readonly string[] = 'value' in lived ? lived.value : [],
    again = useAgainWith(plug, trade, go);
  // Until it is known what they have lived already, nothing is offered a second time.
  if (!trade || !again || (store && !('value' in lived)) || had.includes(nameOf(trade))) return null;
  return () => {
    store?.set([nameOf(trade), ...had].slice(0, LIVED));
    again();
  };
}
