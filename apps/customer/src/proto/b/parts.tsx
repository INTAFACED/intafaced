import type { ReactNode } from 'react';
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

export function Tab({
  on,
  children,
  onClick,
  count,
  bar,
}: {
  on: boolean;
  children: ReactNode;
  onClick: () => void;
  count?: number;
  bar?: string;
}) {
  return (
    <button type="button" className="wb-tab" aria-pressed={on} onClick={onClick}>
      {children}
      {count !== undefined && (
        <span className="wb-count" data-bar={bar}>
          {count}
        </span>
      )}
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

export function Tick({ coin, children, mark = false }: { coin: string; children: ReactNode; mark?: boolean }) {
  const l = liveOf(coin);
  return (
    <span
      key={l?.last}
      className="wb-tick"
      data-bar-num={mark ? 'mark' : undefined}
      data-flash={l?.dir === 1 ? 'gain' : l?.dir === -1 ? 'down' : undefined}
    >
      {children}
    </span>
  );
}

export const Signed = ({ v, children }: { v: number; children: ReactNode }) => <span className={`wb-${tone(v)}`}>{children}</span>;

export const CoinBadge = ({ coin }: { coin: string }) => (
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
    (v, i) =>
      `${Math.round((i / (values.length - 1)) * w * 10) / 10},${Math.round((h - 1 - ((v - lo) / (hi - lo || 1)) * (h - 2)) * 10) / 10}`,
  );
  const up = values[values.length - 1]! >= values[0]!;
  return (
    <svg className={`wb-spark wb-${up ? 'gain' : 'down'}`} width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline points={pts.join(' ')} fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinejoin="round" />
    </svg>
  );
}
