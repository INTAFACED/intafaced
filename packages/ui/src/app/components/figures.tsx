import type { ReactNode } from 'react';

export function Figures({
  items,
  label,
  big = false,
}: {
  items: readonly { label: string; value: ReactNode }[];
  label?: string;
  big?: boolean;
}) {
  return (
    <dl className={big ? 'app-figs app-figs--big' : 'app-figs'} aria-label={label} data-count={items.length}>
      {items.map((f) => (
        <div key={f.label}>
          <dt>{f.label}</dt>
          <dd className="app-num">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}
