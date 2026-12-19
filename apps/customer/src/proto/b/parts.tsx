import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Coin } from '@intafaced/ui/app';
import { More } from '../box/Rows';
import { liveOf } from './live';
import { tone } from './fmt';

export function Panel({
  label,
  tabs,
  tools,
  children,
  className = '',
  flush = false,
  ...rest
}: {
  label: string;
  tabs?: ReactNode;
  tools?: ReactNode;
  children: ReactNode;
  className?: string;
  flush?: boolean;
} & Record<`data-${string}`, string | undefined>) {
  return (
    <section className={`wb-panel ${className}`} aria-label={label} {...rest}>
      {(tabs || tools) && (
        <header className="wb-panel__head">
          <div className="wb-tabs">{tabs}</div>
          <div className="wb-panel__tools">{tools}</div>
        </header>
      )}
      <div className={flush ? 'wb-panel__body wb-panel__body--flush' : 'wb-panel__body'}>{children}</div>
    </section>
  );
}

export function Tab({ on, children, onClick, count }: { on: boolean; children: ReactNode; onClick: () => void; count?: number }) {
  return (
    <button type="button" className="wb-tab" aria-pressed={on} onClick={onClick}>
      {children}
      {count !== undefined && <span className="wb-count">{count}</span>}
    </button>
  );
}

export function Seg<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <div className="wb-seg" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** A figure that tints for a moment when the price moves: only its colour changes, never its size or place. */
export function Tick({ coin, children }: { coin: string; children: ReactNode }) {
  const dir = liveOf(coin)?.dir ?? 0;
  const last = liveOf(coin)?.last;
  const [flash, setFlash] = useState<0 | 1 | -1>(0);
  const prev = useRef(last);
  useEffect(() => {
    if (prev.current !== undefined && last !== undefined && last !== prev.current) {
      setFlash(dir);
      const id = setTimeout(() => setFlash(0), 520);
      prev.current = last;
      return () => clearTimeout(id);
    }
    prev.current = last;
  }, [last, dir]);
  return (
    <span className="wb-tick" data-flash={flash === 1 ? 'up' : flash === -1 ? 'down' : undefined}>
      {children}
    </span>
  );
}

export const Signed = ({ v, children }: { v: number; children: ReactNode }) => <span className={`wb-${tone(v)}`}>{children}</span>;

export const CoinMark = ({ coin }: { coin: string }) => (
  <span className="wb-coin">
    <Coin asset={coin} />
  </span>
);

export const Dots = ({ thing, label }: { thing: string; label?: string }) => (
  <span className="wb-more">
    <More thing={thing} label={label} />
  </span>
);

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="wb-kbd">{children}</kbd>;
}

export function Spark({ values, w = 64, h = 18 }: { values: number[]; w?: number; h?: number }) {
  if (values.length < 2) return <svg width={w} height={h} aria-hidden="true" />;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const pts = values.map(
    (v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - 1 - ((v - lo) / (hi - lo || 1)) * (h - 2)).toFixed(1)}`,
  );
  const up = values[values.length - 1]! >= values[0]!;
  return (
    <svg className={`wb-spark wb-${up ? 'up' : 'down'}`} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline points={pts.join(' ')} fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
    </svg>
  );
}
