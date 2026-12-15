import { useId, type ReactNode } from 'react';
import { Icon } from './icon.js';

export type Trend = 'gain' | 'loss' | 'flat';
const trendClass = (t: Trend | undefined) => (t === 'gain' ? ' app-gain' : t === 'loss' ? ' app-down' : '');

export function Row({
  lead,
  name,
  sub,
  value,
  note,
  trend,
  noteTrend,
  trailing,
  size = 'two',
  href,
  onPress,
  chevron = false,
  masked = false,
  testId,
  unread = false,
  label,
  subApart = false,
}: {
  lead?: ReactNode;
  name: ReactNode;
  sub?: ReactNode;
  value?: ReactNode;
  note?: ReactNode;
  trend?: Trend;
  noteTrend?: Trend;
  trailing?: ReactNode;
  size?: 'one' | 'two' | 'card';
  href?: string;
  onPress?: () => void;
  chevron?: boolean;
  masked?: boolean;
  testId?: string;
  unread?: boolean;
  label?: string;
  subApart?: boolean;
}) {
  const subId = useId();
  const apart = subApart && onPress !== undefined && !href;
  const marks = {
    'data-testid': testId,
    'data-unread': unread || undefined,
    'aria-label': href || (onPress && !apart) ? label : undefined,
  };
  const plain = !href && !onPress;
  const cls = `app-row${size === 'one' ? ' app-row--one' : size === 'card' ? ' app-row--card' : ''}${plain ? ' app-row--plain' : ''}`;
  const inside = (
    <>
      {lead !== undefined && <span className="app-row__lead">{lead}</span>}
      <span className="app-row__main">
        {apart ? (
          <button
            type="button"
            className="app-row__name app-row__press"
            aria-describedby={sub === undefined ? undefined : subId}
            onClick={onPress}
          >
            {name}
          </button>
        ) : (
          <span className="app-row__name">{name}</span>
        )}
        {sub !== undefined && (
          <span className="app-row__sub" id={apart ? subId : undefined}>
            {sub}
          </span>
        )}
      </span>
      {trailing}
      {(value !== undefined || note !== undefined) && (
        <span className="app-row__end">
          {value !== undefined && <span className={`app-row__value app-num${masked ? ' app-mask' : ''}${trendClass(trend)}`}>{value}</span>}
          {note !== undefined && <span className={`app-row__note app-num${trendClass(noteTrend)}`}>{note}</span>}
        </span>
      )}
      {chevron && (
        <span className="app-row__chev">
          <Icon name="chev" small />
        </span>
      )}
    </>
  );
  if (href)
    return (
      <a {...marks} className={cls} href={href} onClick={onPress}>
        {inside}
      </a>
    );
  if (onPress && !apart)
    return (
      <button {...marks} type="button" className={cls} onClick={onPress}>
        {inside}
      </button>
    );
  return (
    <div {...marks} className={cls}>
      {inside}
    </div>
  );
}

export function Rows({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul className="app-rows" aria-label={label}>
      {children}
    </ul>
  );
}

export function Sparkline({ points: drawn, trend }: { points: readonly (number | string)[]; trend: Trend }) {
  const points = drawn.map(Number);
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const at = (n: number) => String(Math.round(n * 10) / 10);
  const d = points
    .map((v, i) => `${i ? 'L' : 'M'}${at((i * 64) / Math.max(1, points.length - 1))} ${at(22 - ((v - lo) / (hi - lo || 1)) * 20)}`)
    .join(' ');
  return (
    <svg
      className={`app-spark${trend === 'gain' ? ' app-spark--gain' : trend === 'flat' ? ' app-spark--flat' : ''}`}
      viewBox="0 0 64 24"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}
