import * as React from 'react';
import { clsx } from 'clsx';
import { AssetIcon } from './asset-icon.js';
import { AreaChart, type Point } from './b2-charts.js';
import { Pct, Price } from './b2-values.js';

export function ButtonLink({
  tone = 'secondary',
  size = 'md',
  block,
  className,
  ...rest
}: React.AnchorHTMLAttributes<HTMLAnchorElement> & {
  tone?: 'primary' | 'secondary' | 'quiet';
  size?: 'sm' | 'md' | 'lg';
  block?: boolean;
}) {
  return (
    <a
      {...rest}
      className={clsx('lit-button', className)}
      data-slot="button"
      data-variant={tone === 'quiet' ? 'ghost' : tone}
      data-tone={tone}
      data-size={size}
      data-block={block || undefined}
    />
  );
}

export function Display({
  children,
  second,
  as: Tag = 'h1',
  className,
}: {
  children: React.ReactNode;
  second?: React.ReactNode;
  as?: 'h1' | 'h2';
  className?: string;
}) {
  return (
    <Tag className={clsx('lt-display', className)}>
      <span className="lt-display-line">{children}</span>
      {second !== undefined ? <span className="lt-display-line lt-display-second">{second}</span> : null}
    </Tag>
  );
}

export function SectionTitle({ children, as: Tag = 'h2', className }: { children: React.ReactNode; as?: 'h2' | 'h3'; className?: string }) {
  return <Tag className={clsx('lt-section-title', className)}>{children}</Tag>;
}

export function LiveDot({ children, off }: { children: React.ReactNode; off?: boolean }) {
  return (
    <span className="lt-live-mark" data-off={off || undefined}>
      <span className="lt-live-mark-dot" aria-hidden="true" />
      {children}
    </span>
  );
}

export interface StripCell {
  key: string;
  title: React.ReactNode;
  badge?: React.ReactNode;
  body: React.ReactNode;
}

export function TrustStrip({ cells, label }: { cells: readonly StripCell[]; label?: string }) {
  return (
    <ul className="lt-strip" aria-label={label}>
      {cells.map((c) => (
        <li key={c.key}>
          <span className="lt-strip-head">
            <span className="lt-strip-title">{c.title}</span>
            {c.badge}
          </span>
          <span className="lt-strip-body">{c.body}</span>
        </li>
      ))}
    </ul>
  );
}

export function WarnBadge({ children }: { children: React.ReactNode }) {
  return <span className="lt-warn-badge">{children}</span>;
}

export interface FeaturedMarketProps {
  symbol: string;
  name?: string;
  price: string | null;
  change: string | null;
  points?: readonly Point[];
  chartLabel: string;
  asset: string;
  href?: string;
}

export function FeaturedMarket({ symbol, name, price, change, points, chartLabel, asset, href }: FeaturedMarketProps) {
  const body = (
    <>
      <span className="lt-featured-figure">
        <span className="lt-featured-name">
          <AssetIcon asset={symbol} size="sm" />
          <span className="lt-market-symbol">{symbol}</span>
          {name ? <span className="lt-market-full">{name}</span> : null}
        </span>
        <Price className="lt-featured-price" value={price} cents />
        <Pct value={change} />
      </span>
      <span className="lt-featured-chart">
        {points && points.length > 1 ? <AreaChart soft fit tone="ink" label={chartLabel} asset={asset} points={points} /> : null}
      </span>
    </>
  );
  return href ? (
    <a className="lt-featured" href={href}>
      {body}
    </a>
  ) : (
    <div className="lt-featured">{body}</div>
  );
}
