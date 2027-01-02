/** The one question the search offers right now, wherever a search stands. It changes only when its answer would. */
import { useSyncExternalStore } from 'react';
import type { Live, Plug } from '../../plug.ts';
import { NOT_YET } from '../known.ts';
import { usePart } from '../use-live.ts';
import { veil } from '../veil.ts';
import { morningKept, questionsOn, suggestionFor } from './suggestion.ts';

const idle: Live<never> = NOT_YET;
/** `tells`: this search answers how they trade, as Home and the phone do and the desk doesn't. */
export function useSuggestion(plug: Plug, tells = false): string | null {
  const hidden = useSyncExternalStore(veil.watch, veil.on, veil.on),
    enabled = questionsOn(plug);
  usePart(enabled ? plug.dangers : idle, (d) => d.some((x) => x.market));
  usePart(enabled ? plug.positions : idle, (p) => p.length);
  usePart(enabled ? (plug.bills ?? idle) : idle, (b) => b.length);
  usePart(enabled ? plug.orders : idle, (o) => o.length);
  usePart(enabled ? (plug.trades ?? idle) : idle, (t) => `${t?.length} ${t?.[0]?.closedAt}`);
  usePart(enabled ? (morningKept(plug) ?? idle) : idle, (m) => `${m.on} ${m.parts?.length}`);
  usePart(enabled ? plug.who : idle, (w) => w.as);
  return hidden ? null : suggestionFor(plug, tells);
}
