import { ticksNow } from '../../base/checklist.ts';
import type { Draft, Plug } from '../../plug.ts';
import { scopeOf } from '../sent/sent.ts';

/** Called when they press. What it gives back is called once the exchange took the order, and keeps what of their checklist was ticked at the press. */
export function ticksFor(p: Plug, d: Draft): () => void {
  const ticks = 'market' in d ? ticksNow(p) : null,
    scope = scopeOf(p),
    sent = { id: crypto.randomUUID(), at: Date.now() };
  return () => {
    // An answer that comes under another account says nothing about this one.
    if (ticks && 'market' in d && ticks.market === d.market && scope !== '' && scope === scopeOf(p)) p.checks?.keep({ ...sent, ...ticks });
  };
}
