import { isZero } from './dec.ts';
import { oneLineOn } from './one-line.ts';
import { useMemo } from 'react';
import type { Plug } from '../plug.ts';
import { NOT_YET } from './known.ts';
import { useLive, usePart } from './use-live.ts';

export type TicketUnit = 'quote' | 'base' | 'percent' | 'risk' | 'loss';

/** Only an explicit choice overrides history. An unread account keeps Size. */
export function useLossUnit(p: Plug, form: 'desk' | 'phone', perp: boolean) {
  const switched = useMemo(() => oneLineOn(), []);
  const enabled = perp && p.mode !== 'watching' && switched;
  const store = useMemo(() => (enabled ? p.kept?.<TicketUnit | null>(form + ':order-unit', null) : undefined), [p, form, enabled]);
  const saved = useLive(store ?? NOT_YET);
  const choice = saved.is === 'known' ? saved.value : null;
  const check = enabled && !choice && (!store || saved.is === 'known');
  const person = usePart(check ? p.who : NOT_YET, (who) => who.as === 'person');
  // A borrowed account can already have positions, orders and fills. The venue
  // knows which orders the person placed, even on an account they set aside.
  const own = usePart(check && p.mode === 'practice' ? p.account : NOT_YET, (account) => account.hasPlacedOrder ?? null);
  const signedIn = person.is === 'known' && person.value;
  const history = signedIn && (p.mode !== 'practice' || (own.is === 'known' && own.value === null));
  const flat = usePart(history ? p.positions : NOT_YET, (positions) => positions.length === 0);
  const empty = usePart(history ? p.fills : NOT_YET, (fills) => fills.length === 0);
  const unfilled = usePart(history && p.past ? p.past : NOT_YET, (past) =>
    past.every((one) => one.ended !== 'filled' && typeof one.order.filled === 'string' && isZero(one.order.filled)),
  );
  // The fast lists cover only seven days and the last hundred orders. A new device
  // must also see a fresh answer from the exchange going back to the first fill.
  const recentEmpty = history && [flat, empty, unfilled].every((fact) => fact.is === 'known' && fact.value);
  const traded = useLive(recentEmpty ? (p.money?.hasTraded ?? NOT_YET) : NOT_YET);
  const first = (signedIn && own.is === 'known' && own.value === false) || (recentEmpty && traded.is === 'known' && traded.value === false);
  const preferred: TicketUnit =
    choice === 'quote' || choice === 'base' || choice === 'percent' || choice === 'risk' || choice === 'loss'
      ? choice
      : first
        ? 'loss'
        : 'quote';
  return {
    enabled,
    preferred: preferred === 'risk' ? ('loss' as const) : preferred,
    /** Proven to have never ordered, and never chose what an amount counts. */ first: !choice && first,
    remember: (unit: TicketUnit) => store?.set(unit),
  };
}
