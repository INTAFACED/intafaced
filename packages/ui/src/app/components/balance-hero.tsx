import type { ReactNode } from 'react';
import { Amount } from './figure.js';
import { Icon, type IconName } from './icon.js';
import type { Trend } from './row.js';

export function IconKey({
  icon,
  label,
  pressed,
  off = false,
  onPress,
}: {
  icon: IconName;
  label: string;
  pressed?: boolean;
  off?: boolean;
  onPress: () => void;
}) {
  return (
    <button
      type="button"
      className="app-iconkey"
      aria-label={label}
      aria-pressed={pressed}
      aria-disabled={off || undefined}
      onClick={off ? undefined : onPress}
    >
      <Icon name={icon} small />
    </button>
  );
}

export function BalanceHero({
  label,
  value,
  currency,
  decimals = 2,
  change,
  changeTrend = 'flat',
  when,
  hidden,
  onToggleHidden,
}: {
  label: string;
  value: string;
  currency: string;
  decimals?: number;
  change?: ReactNode;
  changeTrend?: Trend;
  when?: ReactNode;
  hidden: boolean;
  onToggleHidden: () => void;
}) {
  return (
    <div className={hidden ? 'app-balance app-hidden' : 'app-balance'}>
      <div className="app-balance__label">
        {label}
        <button
          type="button"
          className="app-iconkey"
          aria-label={hidden ? 'Show figures' : 'Hide figures'}
          aria-pressed={hidden}
          onClick={onToggleHidden}
        >
          <Icon name="eye" small />
        </button>
      </div>
      <div className="app-hero" data-hero="">
        <Amount value={value} decimals={decimals} currency={currency} />
      </div>
      {(change !== undefined || when !== undefined) && (
        <div className="app-balance__change">
          {change !== undefined && (
            <span className={`app-num${changeTrend === 'gain' ? ' app-gain' : changeTrend === 'loss' ? ' app-down' : ''}`}>{change}</span>
          )}
          {when !== undefined && <span className="app-balance__when">{when}</span>}
        </div>
      )}
    </div>
  );
}
