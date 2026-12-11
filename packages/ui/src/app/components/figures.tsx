import type { ReactNode } from 'react';

/** A strip of figures, a label over each, hairlines between. */
export function Figures({ items, label }: { items: readonly { label: string; value: ReactNode }[]; label?: string }) {
  return (
    <dl className="app-figs" aria-label={label} data-count={items.length}>
      {items.map((f) => (
        <div key={f.label}>
          <dt>{f.label}</dt>
          <dd className="app-num">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}
