import { oneLineOn } from './one-line.ts';
import { useMemo } from 'react';
import type { Plug } from '../plug.ts';
import { NOT_YET } from './known.ts';
import { useLive } from './use-live.ts';
import { useNeverOrdered } from './never-ordered.ts';

export type TicketUnit = 'quote' | 'base' | 'percent' | 'risk' | 'loss';

/** Only an explicit choice overrides history. An unread account keeps Size. */
export function useLossUnit(p: Plug, form: 'desk' | 'phone', perp: boolean) {
  const switched = useMemo(() => oneLineOn(), []);
  const enabled = perp && p.mode !== 'watching' && switched;
  const store = useMemo(() => (enabled ? p.kept?.<TicketUnit | null>(form + ':order-unit', null) : undefined), [p, form, enabled]);
  const saved = useLive(store ?? NOT_YET);
  const choice = saved.is === 'known' ? saved.value : null;
  const check = enabled && !choice && (!store || saved.is === 'known');
  const first = useNeverOrdered(p, check);
  const preferred: TicketUnit =
    choice === 'quote' || choice === 'base' || choice === 'percent' || choice === 'risk' || choice === 'loss' ? choice : 'quote';
  return {
    enabled,
    preferred: preferred === 'risk' ? ('loss' as const) : preferred,
    /** Proven to have never ordered, and never chose what an amount counts. */ first: !choice && first,
    remember: (unit: TicketUnit) => store?.set(unit),
  };
}
