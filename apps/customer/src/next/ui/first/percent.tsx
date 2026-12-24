import { useRef, useState } from 'react';

/** One number in the sentence. Tap to type, pull sideways to change it by tenths. */
export function Percent({
  value,
  change,
  min = 0,
  max = 20,
  label,
}: {
  value: number;
  change: (n: number) => void;
  min?: number;
  max?: number;
  label: string;
}) {
  const [typed, write] = useState<string | null>(null);
  const start = useRef<{ x: number; value: number; dragged: boolean } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const shown = typed ?? String(value);
  function put(n: number) {
    write(null);
    change(Math.max(min, Math.min(max, Math.round(n * 10) / 10)));
  }
  return (
    <span
      className="ft-number"
      title="Drag sideways or type a percentage"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, value, dragged: false };
      }}
      onPointerMove={(e) => {
        const anchor = start.current;
        if (!anchor || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const dx = e.clientX - anchor.x;
        if (!anchor.dragged && Math.abs(dx) < 4) return;
        anchor.dragged = true;
        put(anchor.value + dx / 12);
      }}
      onPointerUp={() => {
        if (start.current && !start.current.dragged) {
          field.current?.focus();
          field.current?.select();
        }
        start.current = null;
      }}
      onPointerCancel={() => {
        start.current = null;
      }}
    >
      <input
        inputMode="decimal"
        ref={field}
        aria-label={label}
        value={shown}
        style={{ width: Math.max(1, shown.length) + 'ch' }}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          const text = e.target.value.replace(',', '.');
          if (!/^\d{0,2}(?:\.\d?)?$/.test(text)) return;
          write(text);
          const n = Number(text);
          if (text && n >= min && n <= max) change(n);
        }}
        onBlur={() => write(null)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            put(value + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 1 : 0.1));
          }
        }}
      />
      %
    </span>
  );
}
