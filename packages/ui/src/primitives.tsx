import type { ReactNode, HTMLAttributes } from 'react';

function cx(...values: Array<string | false | undefined | null>): string {
  return values.filter(Boolean).join(' ');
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
  deltaLabel?: string;
}

export function StatBlock({ label, value, deltaLabel, className, ...rest }: StatBlockProps) {
  return (
    <div className={cx('if-stat', className)} {...rest}>
      <span className="if-stat__label">{label}</span>
      <span className="if-stat__value">{value}</span>
      {deltaLabel && <span className="if-stat__delta">{deltaLabel}</span>}
    </div>
  );
}
