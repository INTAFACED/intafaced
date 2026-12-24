/** Six digits from a mail or an authenticator. It is one field, so that the phone can fill it by itself and a whole code can be pasted; the boxes are only drawn under it. */
import { useLayoutEffect, useRef, type JSX } from 'react';

const COUNT = 6;
export function Digits({
  value,
  set,
  full,
  label,
  wrong,
  busy,
}: {
  value: string;
  set(next: string): void;
  /** All six are there. */ full(code: string): void;
  label: string;
  wrong: boolean;
  busy: boolean;
}): JSX.Element {
  const el = useRef<HTMLInputElement>(null);
  // Without a pause between the field that was there and this one, a phone keeps its keyboard up.
  useLayoutEffect(() => el.current?.focus(), []);
  return (
    <div className={`dr-digits${wrong ? ' wrong' : ''}`}>
      <input
        ref={el}
        aria-label={label}
        aria-invalid={wrong}
        autoComplete="one-time-code"
        inputMode="numeric"
        pattern="[0-9]*"
        enterKeyHint="go"
        readOnly={busy}
        value={value}
        onChange={(e) => {
          const next = e.currentTarget.value.replace(/\D/g, '').slice(0, COUNT);
          set(next);
          if (next.length === COUNT && next !== value) full(next);
        }}
      />
      {Array.from({ length: COUNT }, (_, i) => (
        <i key={i} aria-hidden className={i === Math.min(value.length, COUNT - 1) ? 'at' : ''}>
          {value[i] ?? ''}
        </i>
      ))}
    </div>
  );
}
