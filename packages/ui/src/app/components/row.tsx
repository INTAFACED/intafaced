import type { ReactNode } from 'react';
import { Icon } from './icon.js';

export type Trend = 'gain' | 'loss' | 'flat';
const trendClass = (t: Trend | undefined) => (t === 'gain' ? ' app-gain' : t === 'loss' ? ' app-down' : '');

/**
 * A row: 52 for one line, 60 for two, 64 for a card. A gain is lime and a loss the down colour; nothing else in a
 * row is coloured. With neither an address nor a press it is a plain line, not greyed.
 */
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
}) {
  const plain = !href && !onPress;
  const cls = `app-row${size === 'one' ? ' app-row--one' : size === 'card' ? ' app-row--card' : ''}${plain ? ' app-row--plain' : ''}`;
  const inside = (
    <>
      {lead !== undefined && <span className="app-row__lead">{lead}</span>}
      <span className="app-row__main">
        <span className="app-row__name">{name}</span>
        {sub !== undefined && <span className="app-row__sub">{sub}</span>}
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
      <a className={cls} href={href}>
        {inside}
      </a>
    );
  if (onPress)
    return (
      <button type="button" className={cls} onClick={onPress}>
        {inside}
      </button>
    );
  return <div className={cls}>{inside}</div>;
}

/** Rows divided by hairlines. */
export function Rows({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <ul className="app-rows" aria-label={label}>
      {children}
    </ul>
  );
}

/** A small line chart in a row, in the gain or down colour by its trend. */
export function Sparkline({ points, trend }: { points: readonly number[]; trend: Trend }) {
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const at = (n: number) => String(Math.round(n * 10) / 10);
  const d = points
    .map((v, i) => `${i ? 'L' : 'M'}${at((i * 64) / Math.max(1, points.length - 1))} ${at(22 - ((v - lo) / (hi - lo || 1)) * 20)}`)
    .join(' ');
  return (
    <svg
      className={`app-spark${trend === 'gain' ? ' app-spark--gain' : ''}`}
      viewBox="0 0 64 24"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
  );
}
