/** The one field for an amount in rupiah. It groups the thousands while somebody types, and the cursor stays behind the digit they typed. */
import { useLayoutEffect, useRef, type JSX } from 'react';
import { typedRupiah } from '../../../base/rupiah.ts';
import { useSpeech } from '../../../speech/speech.ts';

const digitsIn = (text: string): number => text.replace(/\D/g, '').length;
export function RupiahIn({
  label,
  value,
  set,
  busy,
  focus = false,
}: {
  label: string;
  value: string;
  set(to: string): void;
  busy: boolean;
  focus?: boolean;
}): JSX.Element {
  const field = useRef<HTMLInputElement>(null),
    // How many digits stand behind the cursor: that is the same before and after the grouping.
    behind = useRef<number | null>(null),
    own = useSpeech().lang === 'id' ? '.' : undefined,
    shown = typedRupiah(value, '', own);
  useLayoutEffect(() => {
    const after = behind.current;
    behind.current = null;
    if (after === null || !field.current) return;
    let at = shown.length;
    while (at > 0 && digitsIn(shown.slice(at)) < after) at--;
    // Before the sign, so that Backspace takes out the digit they have just typed.
    if (at > 0 && /\D/.test(shown[at - 1]!)) at--;
    field.current.setSelectionRange(at, at);
  });
  return (
    <span className="till-amount">
      <span aria-hidden>Rp</span>
      <input
        ref={field}
        aria-label={label}
        inputMode="numeric"
        placeholder="0"
        autoComplete="off"
        maxLength={16}
        autoFocus={focus && matchMedia('(pointer: fine)').matches}
        disabled={busy}
        value={shown}
        onChange={({ target }) => {
          const next = typedRupiah(target.value, shown, own);
          // What they wrote in a way of their own keeps its cursor by itself.
          if (next !== target.value) behind.current = digitsIn(target.value.slice(target.selectionStart ?? target.value.length));
          set(next);
        }}
      />
    </span>
  );
}
