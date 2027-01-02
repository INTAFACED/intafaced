/** How much of something, under one thumb: it runs from nothing to all of it, holds at each quarter, and the thumb feels those. */
import type { CSSProperties, JSX } from 'react';
import { tick } from './touch.ts';

const QUARTERS = [0, 25, 50, 75, 100] as const;
/** Within so many hundredths of a quarter the thumb means that quarter. */
const HOLDS = 2;
export function Slider({ label, at, set }: { label: string; /** In percent. */ at: number; set(percent: number): void }): JSX.Element {
  const shown = Math.max(0, Math.min(100, Math.round(at)));
  return (
    <label className="f-slide nodrag" style={{ '--at': `${shown}%` } as CSSProperties}>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={shown}
        aria-label={label}
        aria-valuetext={`${shown}%`}
        onKeyDown={(e) => {
          // A key goes past a quarter: only a thumb is held there.
          const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key];
          if (!by) return;
          e.preventDefault();
          set(Math.max(0, Math.min(100, shown + by)));
        }}
        onChange={(e) => {
          const to = Number(e.target.value),
            near = QUARTERS.find((q) => Math.abs(q - to) <= HOLDS) ?? to;
          if (near === shown) return;
          if (near % 25 === 0) tick(4);
          set(near);
        }}
      />
      <span aria-hidden>
        {QUARTERS.map((q) => (
          <i key={q} className={q <= shown ? 'on' : ''} style={{ insetInlineStart: `${q}%` }} />
        ))}
      </span>
    </label>
  );
}
