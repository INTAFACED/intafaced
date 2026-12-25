import type { ReactNode, HTMLAttributes } from 'react';

type Direction = 'up' | 'down' | 'flat';

function cx(...values: Array<string | false | undefined | null>): string {
  return values.filter(Boolean).join(' ');
}

export function directionOf(change: number | string): Direction {
  if (typeof change === 'number') {
    if (!Number.isFinite(change) || change === 0) return 'flat';
    return change > 0 ? 'up' : 'down';
  }
  const m = /^\s*([+\-\u2212])?(\d*)(?:\.(\d*))?\s*%?\s*$/.exec(change);
  if (!m || (!m[2] && !m[3]) || /^0*$/.test(`${m[2]}${m[3] ?? ''}`)) return 'flat';
  return m[1] === '-' || m[1] === '\u2212' ? 'down' : 'up';
}

export interface PanelProps extends Omit<HTMLAttributes<HTMLElement>, 'title'> {
  title?: ReactNode;
  actions?: ReactNode;
  live?: boolean;
  children: ReactNode;
}

export function Panel({ title, actions, live = false, children, className, ...rest }: PanelProps) {
  return (
    <section className={cx('if-panel', className)} data-live={live} {...rest}>
      {(title || actions) && (
        <header className="if-panel__header">
          {title && <h2 className="if-panel__title">{title}</h2>}
          {actions}
        </header>
      )}
      <div className="if-panel__body">{children}</div>
    </section>
  );
}

export interface StatBlockProps extends HTMLAttributes<HTMLDivElement> {
  label: ReactNode;
  value: ReactNode;
  delta?: number | string;
  deltaLabel?: string;
}

export function StatBlock({ label, value, delta, deltaLabel, className, ...rest }: StatBlockProps) {
  const direction = delta === undefined ? 'flat' : directionOf(delta);

  return (
    <div className={cx('if-stat', className)} {...rest}>
      <span className="if-stat__label">{label}</span>
      <span className="if-stat__value">{value}</span>
      {(delta !== undefined || deltaLabel) && (
        <span className="if-stat__delta" data-direction={direction}>
          {deltaLabel ?? `${direction === 'up' ? '+' : ''}${delta}`}
        </span>
      )}
    </div>
  );
}
