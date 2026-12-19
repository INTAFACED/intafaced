import type { ReactNode } from 'react';
import { OnlyOn } from '../../product.js';

export function Figures({
  items,
  label,
  big = false,
  wrap = false,
}: {
  items: readonly { label: string; phoneLabel?: string; value: ReactNode }[];
  label?: string;
  big?: boolean;
  wrap?: boolean;
}) {
  return (
    <dl
      className={['app-figs', big ? 'app-figs--big' : '', wrap ? 'app-figs--wrap' : ''].filter(Boolean).join(' ')}
      aria-label={label}
      data-count={items.length}
    >
      {items.map((f) => (
        <div key={f.label}>
          <dt>
            {f.phoneLabel === undefined ? (
              f.label
            ) : (
              <>
                <OnlyOn on="desktop">
                  <span>{f.label}</span>
                </OnlyOn>
                <OnlyOn on="phone">
                  <span>{f.phoneLabel}</span>
                </OnlyOn>
              </>
            )}
          </dt>
          <dd className="app-num">{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}
