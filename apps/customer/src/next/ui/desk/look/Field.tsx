import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Dec } from '../../../plug';
import { fieldReads, withoutDoubt, type Counts } from '../../../base/command/field-number';
import { WhichNumber } from '../../columns/which-number';
import { isDec, max, min } from '../../../base/dec';
import { pointOf } from '../../../base/size';
import { nudge } from './number';

type Props = {
  label: string;
  value: string;
  change?: (v: string) => void;
  unit?: string;
  children?: ReactNode;
  readOnly?: boolean;
  step?: Dec;
  /** How far the arrows, the wheel and a drag may go. What is typed stays as it is typed. */
  range?: readonly [least: Dec, most: Dec];
  hint?: string;
  /** What is typed here, so that "1.000" is asked and never guessed. */
  counts?: Counts | undefined;
  /** The window begins in this field. What stands in it is marked, so that typing replaces it. */
  startHere?: boolean;
  finish?: () => void;
};
const stepCount = (count: number, shift: boolean) => count * (shift ? 10 : 1);

export function Field({
  label,
  value,
  change,
  unit,
  children,
  readOnly = false,
  step = '1',
  range,
  hint,
  counts,
  finish,
  startHere,
}: Props) {
  /** "0,5" is a half here too, as in every other field. */
  const read = (typed: string): string => fieldReads(typed, counts);
  const id = useId(),
    box = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null);
  const start = useRef<{ value: string; x: number; y: number; label: boolean } | null>(null),
    begun = useRef(false);
  // The person's own signs stay until they leave the field: "1." is on its way to "1.5".
  const [raw, hear] = useState<string | null>(null);
  const moved = (from: string, n: number) => {
    const to = nudge(from, step, n);
    return range && isDec(to) ? min(max(to, range[0]), range[1]) : to;
  };
  const adjust = useRef<(n: number) => void>(() => {});
  adjust.current = (n) => {
    if (!readOnly) change?.(moved(withoutDoubt(value), n));
  };
  useEffect(() => {
    const el = box.current!;
    const wheel = (e: WheelEvent) => {
      // A scroll through the ticket can never alter an unfocused amount.
      if (readOnly || !e.deltaY || document.activeElement !== input.current) return;
      e.preventDefault();
      adjust.current(stepCount(-Math.sign(e.deltaY), e.shiftKey));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [readOnly]);
  return (
    <>
      <div
        ref={box}
        className="field numeric"
        data-label={label}
        title={hint ?? 'Drag the label or use ↑ ↓. Shift moves ten steps.'}
        onPointerDown={(e) => {
          if (readOnly || e.button !== 0 || !(e.target instanceof Element) || e.target.closest('button,select')) return;
          const label = e.target !== input.current;
          if (!label && e.pointerType === 'touch') return;
          start.current = { value: withoutDoubt(value), ...pointOf(e), label };
          if (label) {
            e.preventDefault();
            input.current?.focus();
            e.currentTarget.setPointerCapture(e.pointerId);
          }
        }}
        onPointerMove={(e) => {
          const s = start.current;
          if (!s || !e.buttons) return;
          const at = pointOf(e),
            dx = at.x - s.x,
            dy = s.y - at.y;
          const distance = s.label && Math.abs(dx) > Math.abs(dy) ? dx : dy;
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) {
            if (Math.abs(dx) > Math.max(4, Math.abs(dy))) {
              start.current = null;
              return;
            }
            if (Math.abs(distance) < 5) return;
            e.currentTarget.setPointerCapture(e.pointerId);
          }
          change?.(moved(s.value, stepCount(Math.trunc(distance / 5), e.shiftKey)));
        }}
        onPointerUp={() => {
          start.current = null;
        }}
        onPointerCancel={() => {
          start.current = null;
        }}
        onLostPointerCapture={() => {
          start.current = null;
        }}
      >
        <label htmlFor={id}>{label}</label>
        <input
          ref={input}
          data-start={startHere || undefined}
          id={id}
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          readOnly={readOnly}
          value={raw !== null && read(raw) === value ? raw : withoutDoubt(value)}
          onKeyDown={(e) => {
            if (readOnly || e.nativeEvent.isComposing || e.altKey || e.metaKey || e.ctrlKey || !['ArrowUp', 'ArrowDown'].includes(e.key))
              return;
            e.preventDefault();
            e.stopPropagation();
            adjust.current(stepCount(e.key === 'ArrowUp' ? 1 : -1, e.shiftKey));
          }}
          onFocus={(e) => {
            if (startHere && !begun.current) e.currentTarget.select();
            begun.current = true;
            if (!readOnly) change?.(value);
          }}
          onBlur={() => {
            hear(null);
            finish?.();
          }}
          onChange={(e) => {
            hear(e.target.value);
            change?.(read(e.target.value));
          }}
        />
        {unit && <small>{unit}</small>}
        {children}
      </div>
      {/* Under the box and not in it: in a narrow ticket it took the room of the amount. */}
      {change && <WhichNumber value={value} pick={change} unit={counts === 'dollars' ? '$' : ''} />}
    </>
  );
}

/** Keep the platform picker and its keyboard search. The adjacent label is
 * the drag handle, so selecting a value never starts a drag. */
export function Leverage({
  value,
  change,
  limit,
  name = 'Leverage',
  label = name,
  choices,
}: {
  value: string;
  change: (v: string) => void;
  limit?: number | null;
  name?: string;
  label?: string;
  choices?: readonly number[];
}) {
  const select = useRef<HTMLSelectElement>(null);
  const start = useRef<{ index: number; x: number; y: number } | null>(null);
  const options = choices ?? Array.from({ length: limit ?? 0 }, (_, i) => i + 1);
  const index = options.indexOf(Number(value));
  const move = useRef<(n: number, from?: number) => void>(() => {});
  move.current = (n, from = index) => {
    if (from < 0) return;
    const next = options[Math.max(0, Math.min(options.length - 1, from + n))];
    if (next != null && String(next) !== value) change(String(next));
  };
  useEffect(() => {
    const el = select.current!;
    const wheel = (e: WheelEvent) => {
      if (!e.deltaY || el.ownerDocument.activeElement !== el) return;
      e.preventDefault();
      move.current(stepCount(-Math.sign(e.deltaY), e.shiftKey));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  return (
    <span className="leveragePicker">
      <small
        title="Drag to adjust leverage"
        onPointerDown={(e) => {
          if (e.button !== 0 || index < 0) return;
          e.preventDefault();
          select.current?.focus();
          start.current = { index, ...pointOf(e) };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const s = start.current;
          if (!s || !e.buttons) return;
          const at = pointOf(e),
            dx = at.x - s.x,
            dy = s.y - at.y;
          move.current(stepCount(Math.trunc((Math.abs(dx) > Math.abs(dy) ? dx : dy) / 5), e.shiftKey), s.index);
        }}
        onLostPointerCapture={() => {
          start.current = null;
        }}
      >
        {label}
      </small>
      <select
        aria-label={name}
        ref={select}
        disabled={!options.length}
        value={value}
        onKeyDown={(e) => {
          if (e.altKey || e.ctrlKey || e.metaKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
          e.preventDefault();
          e.stopPropagation();
          move.current(stepCount(e.key === 'ArrowUp' ? 1 : -1, e.shiftKey));
        }}
        onChange={(e) => change(e.target.value)}
      >
        {index < 0 && (
          <option disabled value={value}>
            {value ? value + '×' : 'Unknown'}
          </option>
        )}
        {options.map((n) => (
          <option key={n} value={n}>
            {n}×
          </option>
        ))}
      </select>
    </span>
  );
}
