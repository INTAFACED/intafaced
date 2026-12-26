/** Whether a closed trade that lost can be lived again now, and the way there. Every place that shows such a trade asks here, so that all of them offer it alike. */
import { useEffect, useState } from 'react';
import { NOT_YET } from './known.ts';
import { askReplay, replayFrom, type AskedTrade } from './replay-of.ts';
import { useLive } from './use-live.ts';
import type { Dec, Live, Plug } from '../plug.ts';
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
