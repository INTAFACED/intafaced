import { isZero } from './dec.ts';
import { oneLineOn } from './one-line.ts';
import { useMemo } from 'react';
import type { Plug } from '../plug.ts';
import { NOT_YET } from './known.ts';
import { useLive, usePart } from './use-live.ts';

export type TicketUnit = 'quote' | 'base' | 'percent' | 'risk' | 'loss';

/** Use the same evidence as daily.todo, checking freshness on each source before the summary combines them.
 * Keep the choice per person, with separate units for each form. An unread history never counts as empty. */
export function useLossUnit(p: Plug, form: 'desk' | 'phone', perp: boolean) {
  const switched = useMemo(() => oneLineOn(), []);
  const enabled = perp && p.mode !== 'watching' && switched;
  const store = useMemo(() => (enabled ? p.kept?.<TicketUnit | null>(form + ':order-unit', null) : undefined), [p, form, enabled]);
  const saved = useLive(store ?? NOT_YET);
  const choice = saved.is === 'known' ? saved.value : null;
  const check = enabled && !choice;
  const person = usePart(check ? p.who : NOT_YET, (who) => who.as === 'person');
  const flat = usePart(check ? p.positions : NOT_YET, (positions) => positions.length === 0);
  const empty = usePart(check ? p.fills : NOT_YET, (fills) => fills.length === 0);
  const unfilled = usePart(check && p.past ? p.past : NOT_YET, (past) =>
    past.every((one) => one.ended !== 'filled' && typeof one.order.filled === 'string' && isZero(one.order.filled)),
  );
  const first = [person, flat, empty, unfilled].every((fact) => fact.is === 'known' && fact.value);
  const preferred: TicketUnit =
    choice === 'quote' || choice === 'base' || choice === 'percent' || choice === 'risk' || choice === 'loss'
      ? choice
      : first
        ? 'loss'
        : 'quote';
  return { enabled, preferred: preferred === 'risk' ? ('loss' as const) : preferred, remember: (unit: TicketUnit) => store?.set(unit) };
}
