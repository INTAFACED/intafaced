import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Coin } from '@intafaced/ui/app';
import { openPageMenu } from '../box/ui';
import { thingOf } from '../box/actions';

/** A Tier 2 reading panel: solid, with an optical rim. Its own chrome stays at or under 28 px. */
export function Panel({
  name,
  tabs,
  right,
  children,
  className,
  link,
  area,
  dashed,
  bar,
}: {
  name?: string;
  tabs?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
  link?: 'a' | 'b' | 'off';
  area?: string;
  dashed?: boolean;
  bar?: string;
}) {
  return (
    <section
      className={`evo-panel ${className ?? ''}`}
      style={area ? { gridArea: area } : undefined}
      aria-label={name}
      data-dashed={dashed ? '' : undefined}
      data-bar={bar}
    >
      {tabs || right || link ? (
        <div className="evo-panel__bar">
          {link ? (
            <i
              className="evo-link"
              data-link={link}
              title={link === 'off' ? 'Not linked to the order ticket' : `Link group ${link.toUpperCase()}`}
            />
          ) : null}
          <div className="evo-panel__tabs">{tabs}</div>
          <div className="evo-panel__right">{right}</div>
        </div>
      ) : null}
      <div className="evo-panel__body">{children}</div>
    </section>
  );
}

export function Tabs<T extends string>({
  value,
  set,
  items,
  label,
}: {
  value: T;
  set: (v: T) => void;
  items: readonly (readonly [T, ReactNode])[];
  label: string;
}) {
  return (
    <div className="evo-tabs" role="tablist" aria-label={label}>
      {items.map(([id, text]) => (
        <button key={id} type="button" role="tab" aria-selected={value === id} onClick={() => set(id)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export function Seg<T extends string>({
  value,
  set,
  items,
  label,
  small,
}: {
  value: T;
  set: (v: T) => void;
  items: readonly (readonly [T, ReactNode])[];
  label: string;
  small?: boolean;
}) {
  return (
    <div className={`evo-seg${small ? ' evo-seg--s' : ''}`} role="radiogroup" aria-label={label}>
      {items.map(([id, text]) => (
        <button key={id} type="button" role="radio" aria-checked={value === id} onClick={() => set(id)}>
          {text}
        </button>
      ))}
    </div>
  );
}

export const CoinMark = ({ coin }: { coin: string }) => <Coin asset={coin} />;

/** A figure that washes once when its value moves; never animates layout. */
export function Live({ value, children, className, num }: { value: string; children?: ReactNode; className?: string; num?: string }) {
  const prev = useRef(value);
  const [dir, setDir] = useState<'up' | 'down' | null>(null);
  useEffect(() => {
    if (prev.current === value) return;
    const a = Number(prev.current.replace(/[^0-9.-]/g, ''));
    const b = Number(value.replace(/[^0-9.-]/g, ''));
    prev.current = value;
    setDir(b > a ? 'up' : b < a ? 'down' : null);
    const t = window.setTimeout(() => setDir(null), 520);
    return () => window.clearTimeout(t);
  }, [value]);
  return (
    <span className={`evo-live ${className ?? ''}`} data-wash={dir ?? undefined} data-bar-num={num}>
      {children ?? value}
    </span>
  );
}

/** The ⋯ key on a row: the same action menu as right-click and ⌘K. */
export function More({ thing, label }: { thing: string; label: string }) {
  return (
    <button
      type="button"
      className="evo-more"
      aria-label={`Actions for ${label}`}
      onClick={(e) => {
        e.stopPropagation();
        const t = thingOf(thing);
        if (!t) return;
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        openPageMenu(t, r.right - 8, r.bottom + 4);
      }}
    >
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <circle cx="3.5" cy="8" r="1.3" />
        <circle cx="8" cy="8" r="1.3" />
        <circle cx="12.5" cy="8" r="1.3" />
      </svg>
    </button>
  );
}

export function Spark({ points, up }: { points: readonly number[]; up: boolean }) {
  if (points.length < 2) return <svg className="evo-spark" aria-hidden="true" />;
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const d = points
    .map((p, i) => `${i ? 'L' : 'M'}${((i / (points.length - 1)) * 64).toFixed(1)},${(18 - ((p - lo) / (hi - lo || 1)) * 16).toFixed(1)}`)
    .join('');
  return (
    <svg className="evo-spark" viewBox="0 0 64 20" data-up={up ? '' : undefined} aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
