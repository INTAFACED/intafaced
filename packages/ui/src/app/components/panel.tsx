import type { ReactNode } from 'react';

/** A panel: raised with a lit top edge, divided inside by hairlines, never boxed. */
export function Panel({
  title,
  count,
  action,
  tools,
  children,
  label,
}: {
  title?: ReactNode;
  count?: ReactNode;
  action?: ReactNode;
  tools?: ReactNode;
  children?: ReactNode;
  label?: string;
}) {
  return (
    <section className="app-panel" aria-label={label}>
      {title !== undefined && (
        <div className="app-panel__head">
          <h2 className="app-head">
            {title}
            {count !== undefined && <span className="app-panel__count">{count}</span>}
          </h2>
          {action}
        </div>
      )}
      {tools !== undefined && <div className="app-panel__tools">{tools}</div>}
      {children}
    </section>
  );
}
