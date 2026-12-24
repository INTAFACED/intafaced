/** One press, and nobody reads over a shoulder what somebody has. The same press shows it again. */
import type { JSX } from 'react';
import { useKnown, usePlug } from '../columns/kit.tsx';
import { Mark } from './bits.tsx';

/** Whether amounts are hidden, and the press that turns it. Null: here nothing can hide them. */
export function useHidden(): { on: boolean; turn(): void } | null {
  const p = usePlug().person,
    s = useKnown(p?.settings);
  if (!p || s?.hideAmounts === undefined) return null;
  const on = s.hideAmounts;
  return { on, turn: () => void p.do({ do: 'set', settings: { hideAmounts: !on } }) };
}
export function Eye(): JSX.Element | null {
  const it = useHidden();
  return it ? (
    <button type="button" className="me-eye" aria-label="Hide my amounts" aria-pressed={it.on} onClick={it.turn}>
      <Mark of={it.on ? 'closed' : 'eye'} />
    </button>
  ) : null;
}
