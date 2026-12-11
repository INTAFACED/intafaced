import * as React from 'react';
import { clsx } from 'clsx';
import { AssetIcon } from './asset-icon.js';
import { TileRow } from './page-grid.js';
import { Star } from 'lucide-react';
import { Price } from './b2-values.js';

type Div = React.HTMLAttributes<HTMLDivElement>;

export function MarketBoard({ className, ...rest }: Div) {
  return <div {...rest} className={clsx('lt-market-board', className)} />;
}

export interface MarketHeroProps extends Omit<React.HTMLAttributes<HTMLElement>, 'title'> {
  label: string;
  picks?: React.ReactNode;
  asset: string;
  symbol: React.ReactNode;
  tag?: React.ReactNode;
  name?: React.ReactNode;
  price: string;
  change: React.ReactNode;
  action?: React.ReactNode;
  stats: ReadonlyArray<readonly [label: string, value: string]>;
  chartTitle: React.ReactNode;
  chart: React.ReactNode;
}

export function MarketHero({
  label,
  picks,
  asset,
  symbol,
  tag,
  name,
  price,
  change,
  action,
  stats,
  chartTitle,
  chart,
  className,
  ...rest
}: MarketHeroProps) {
  return (
    <section {...rest} className={clsx('lt-market-hero', className)} aria-label={label}>
      <div className="lt-market-hero-main">
        {picks ? <div className="lt-market-hero-picks">{picks}</div> : null}
        <div className="lt-market-hero-name">
          <AssetIcon asset={asset} size="md" />
          <span className="lt-market-hero-pair">
            <span className="lt-market-name">
              <strong>{symbol}</strong>
              {tag}
            </span>
            {name ? <span className="lt-market-hero-dim">{name}</span> : null}
          </span>
        </div>
        <p className="lt-market-hero-price" dir="ltr">
          <Price value={price} cents />
        </p>
        <p className="lt-market-hero-change">{change}</p>
        {action ? <div className="lt-market-hero-go">{action}</div> : null}
        <dl className="lt-market-hero-stats">
          {stats.map(([statLabel, value]) => (
            <div key={statLabel}>
              <dt>{statLabel}</dt>
              <dd dir="ltr">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="lt-market-hero-chart">
        <span className="lt-market-hero-dim" data-part="chart-title">
          {chartTitle}
        </span>
        {chart}
      </div>
    </section>
  );
}

export function Dim({ children }: { children: React.ReactNode }) {
  return <span className="lt-market-hero-dim">{children}</span>;
}

export function MarketHeroSkeleton() {
  return <div className="lt-market-hero lt-market-bone-block" data-size="hero" aria-hidden="true" />;
}

export function MarketBoardSkeleton({ tiles = 6, className, ...rest }: Div & { tiles?: number }) {
  return (
    <div {...rest} className={clsx('lt-market-board', className)} aria-hidden="true">
      <MarketHeroSkeleton />
      <TileRow min="card">
        {Array.from({ length: tiles }, (_, index) => (
          <div key={index} className="lt-mover lt-market-bone-block" data-size="tile" />
        ))}
      </TileRow>
    </div>
  );
}

export function ToolbarEnd({ className, ...rest }: Div) {
  return <div {...rest} className={clsx('lt-toolbar-end', className)} />;
}

export function FootNotes({ className, ...rest }: React.HTMLAttributes<HTMLUListElement>) {
  return <ul {...rest} className={clsx('lt-footnotes', className)} />;
}

export type StarToggleProps =
  | { label: string; href: string; on?: undefined; onToggle?: undefined }
  | { label: string; on: boolean; onToggle: () => void; href?: undefined };

export function StarToggle(props: StarToggleProps) {
  if (props.href !== undefined)
    return (
      <a className="lt-star" href={props.href} aria-label={props.label}>
        <Star size={16} aria-hidden="true" />
      </a>
    );
  return (
    <button type="button" className="lt-star" aria-pressed={props.on} aria-label={props.label} onClick={props.onToggle}>
      <Star size={16} aria-hidden="true" fill={props.on ? 'currentColor' : 'none'} />
    </button>
  );
}
