/** A short choice as a small press. The phone's own list opens over it: it is large enough for any thumb, and a screen reader knows it. */
import type { JSX } from 'react';
import { tick } from './touch.ts';

export function Pick<T extends string>({
  label,
  value,
  of,
  set,
  shows,
}: {
  label: string;
  value: T;
  of: readonly (readonly [T, string])[];
  set(to: T): void;
  /** What stands there, where that is more than the chosen word. */ shows?: string;
}): JSX.Element {
  return (
    <span className="p-pick">
      <span aria-hidden>{shows ?? of.find(([k]) => k === value)?.[1] ?? ''}</span>
      <svg viewBox="0 0 10 10" aria-hidden>
        <path d="M2 3.500l3 3 3-3" />
      </svg>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => {
          tick(4);
          set(e.target.value as T);
        }}
      >
        {of.map(([k, w]) => (
          <option key={k} value={k}>
            {w}
          </option>
        ))}
      </select>
    </span>
  );
}
