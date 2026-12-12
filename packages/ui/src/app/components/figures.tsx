import type { ReactNode } from 'react';

export function Figures({ items, label }: { items: readonly { label: string; phoneLabel?: string; value: ReactNode }[]; label?: string }) {
  return (
    <dl className="app-figs" aria-label={label} data-count={items.length}>
      {items.map((f) => (
        <div key={f.label}>
          <dt>
            {f.phoneLabel === undefined ? (
              f.label
            ) : (
              <>
                <span className="app-only-l">{f.label}</span>
                <span className="app-only-p">{f.phoneLabel}</span>
              </>
            )}
          </dt>
          <dd className="app-num">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}
