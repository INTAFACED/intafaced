import type { ReactNode } from 'react';
import { Icon } from './icon.js';
import type { Trend } from './row.js';

const trendCls = (t: Trend | undefined) => (t === 'gain' ? ' app-gain' : t === 'loss' ? ' app-down' : '');

export function BentoGrid({
  cols = 2,
  label,
  children,
  compact,
}: {
  compact?: boolean;
  cols?: 2 | 3 | 4;
  label?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`app-bento app-bento--${cols}${compact ? ' app-bento--compact' : ''}`}
      role={label ? 'group' : undefined}
      aria-label={label}
    >
      {children}
    </div>
  );
}

export function BentoTile({
  label,
  value,
  meta,
  trend,
  visual,
  span,
  href,
  onPress,
  masked = false,
  testId,
  marks,
}: {
  label: ReactNode;
  value: ReactNode;
  meta?: ReactNode;
  trend?: Trend;
  visual?: ReactNode;
  span?: 'wide' | 'full';
  href?: string;
  onPress?: () => void;
  masked?: boolean;
  testId?: string;
  marks?: Record<`data-${string}`, string | undefined>;
}) {
  const cls = [
    'app-bento__tile',
    span === 'wide' ? 'app-bento__tile--wide' : span === 'full' ? 'app-bento__tile--full' : '',
    href || onPress ? 'app-bento__tile--press' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const inside = (
    <>
      <span className="app-bento__top">
        <span className="app-bento__label">{label}</span>
        {(href || onPress) && (
          <span className="app-row__chev" aria-hidden="true">
            <Icon name="chev" small />
          </span>
        )}
      </span>
      {value !== undefined && value !== null && (
        <span className={`app-bento__value app-num${masked ? ' app-mask' : ''}${trendCls(trend)}`}>{value}</span>
      )}
      {visual !== undefined && <span className="app-bento__visual">{visual}</span>}
      {meta !== undefined && <span className="app-bento__meta">{meta}</span>}
    </>
  );
  if (href)
    return (
      <a className={cls} href={href} onClick={onPress} data-testid={testId} {...marks}>
        {inside}
      </a>
    );
  if (onPress)
    return (
      <button type="button" className={cls} onClick={onPress} data-testid={testId} {...marks}>
        {inside}
      </button>
    );
  return (
    <div className={cls} data-testid={testId} {...marks}>
      {inside}
    </div>
  );
}
