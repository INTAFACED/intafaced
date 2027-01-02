/** A number in a field, outside the desk. How it is read stands in base/command/numbers.ts; what is ambiguous stands there as it was understood once the hand leaves the field. */
import { useLayoutEffect, useRef, useState, type ChangeEvent } from 'react';
import { fieldReads, withoutDoubt, type Counts } from '../../base/command/field-number.ts';
import { plainly } from '../../base/command/number-read.ts';

export { plainly };
export const grouped = (t: string): string =>
  /^\d{4,}(\.\d*)?$/.test(t) ? t.replace(/^\d+/, (w) => w.replace(/\B(?=(\d{3})+$)/g, ',')) : t;

/**
 * What stands in a field while it is typed in, and what it means. The person's own signs stay until they leave it. `words`: "0.01 btc" and "$500"
 * may be typed as they are said. `counts`: what the field counts, so that "1.000" is asked and never guessed. A field that was emptied stays empty until the hand leaves it, also where an empty one falls back to a price that was
 * offered: what is typed next is the whole price, and never stands in front of the old one. `group`: thousands get their comma while they are typed, and the cursor stays behind the digit it stood behind.
 */
export function useNumber(
  value: string,
  set: (t: string) => void,
  {
    words = false,
    group = false,
    signed = false,
    counts,
  }: { words?: boolean; group?: boolean; /** It may lie below zero. */ signed?: boolean; counts?: Counts | undefined } = {},
): { value: string; onChange(e: ChangeEvent<HTMLInputElement>): void; left(): void } {
  const [raw, hear] = useState<string | null>(null),
    [, draw] = useState(0),
    back = useRef<string | null>(null),
    own = raw !== null && (fieldReads(raw, counts) === value || (raw === '' && (back.current ??= value) === value)) ? raw : null,
    at = own ?? withoutDoubt(value),
    ours = group && !at.includes(','),
    hand = useRef<{ el: HTMLInputElement; at: number } | null>(null);
  useLayoutEffect(() => {
    const h = hand.current;
    hand.current = null;
    if (!h || document.activeElement !== h.el) return;
    const v = h.el.value;
    let i = 0;
    for (let n = h.at; i < v.length && n > 0; i++) if (!(ours && v[i] === ',')) n--;
    if (h.el.selectionStart !== i || h.el.selectionEnd !== i) h.el.setSelectionRange(i, i);
  });
  return {
    value: ours ? grouped(at) : at,
    onChange: (e) => {
      const el = e.target,
        v = el.value,
        n = e.nativeEvent as InputEvent,
        sel = el.selectionStart ?? v.length,
        put = n.data && v.slice(0, sel).endsWith(n.data) ? n.data : '';
      // The commas this field put there itself are not the person's. One that was just typed is.
      const clean = (x: string): string => x.replace(words ? /[^\d.,a-z $]/gi : signed ? /[^\d.,-]/g : /[^\d.,]/g, ''),
        bare = (x: string): string => clean(ours && grouped(at) !== at ? x.replace(/,/g, '') : x);
      let a = bare(v.slice(0, sel - put.length)) + clean(put),
        z = bare(v.slice(sel));
      // Only a comma of the field was taken away: the digit behind it is what was meant.
      if (a + z === at && n.inputType === 'deleteContentBackward') a = a.slice(0, -1);
      else if (a + z === at && n.inputType === 'deleteContentForward') z = z.slice(1);
      hand.current = { el, at: a.length };
      back.current = null;
      hear(a + z);
      set(fieldReads(a + z, counts));
      draw((x) => x + 1);
    },
    left: () => hear(null),
  };
}

/**
 * An offered price goes on following the market under the hand, and each new one takes the selection away: what was typed then stood behind the old price
 * (".40658.70"). So until somebody types, moves the cursor or leaves, all of it is chosen again. Hand it the field when that gets the focus.
 */
export function useWhole(shown: string): (field: HTMLInputElement) => void {
  const held = useRef<HTMLInputElement | null>(null);
  useLayoutEffect(() => {
    const el = held.current;
    if (el?.value && document.activeElement === el) el.select();
  }, [shown]);
  return (el) => {
    const ends = ['beforeinput', 'keydown', 'pointerdown', 'blur'],
      done = (): void => {
        held.current = null;
        for (const one of ends) el.removeEventListener(one, done);
      };
    held.current = el;
    for (const one of ends) el.addEventListener(one, done);
  };
}
