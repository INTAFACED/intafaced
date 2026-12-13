import * as React from 'react';
import { clsx } from 'clsx';

type Div = React.HTMLAttributes<HTMLDivElement>;

export type PageLayout = 'split' | 'hero' | 'even' | 'full';

export type PageGridProps = Div & {
  layout?: PageLayout;
  panels?: 'tiles';
  scale?: 'auto' | 'off';
};

export function PageGrid({ layout = 'full', scale = 'auto', panels, className, children, ...rest }: PageGridProps) {
  return (
    <div className="lt-page" data-scale={scale} data-panels={panels}>
      <div {...rest} className={clsx('lt-page-grid', className)} data-layout={layout}>
        {children}
      </div>
    </div>
  );
}

export function PageColumn({ span, className, ...rest }: Div & { span?: 'all' }) {
  return <div {...rest} className={clsx('lt-page-col', className)} data-span={span} />;
}

export function TileRow({ min = 'card', label, className, ...rest }: Div & { min?: 'narrow' | 'card' | 'wide'; label?: string }) {
  const region = min === 'card' && label ? { role: 'region', 'aria-label': label, tabIndex: 0 } : {};
  return <div {...rest} {...region} className={clsx('lt-tile-row', className)} data-min={min} />;
}

export function PanelHead({
  title,
  aside,
  level = 2,
  className,
  ...rest
}: Omit<Div, 'title'> & { title: React.ReactNode; aside?: React.ReactNode; level?: 2 | 3 }) {
  const H = level === 2 ? 'h2' : 'h3';
  return (
    <div {...rest} className={clsx('lt-panel-head', className)} data-part="panel-head">
      <H className="lt-panel-title">{title}</H>
      {aside === undefined ? null : <div className="lt-panel-aside">{aside}</div>}
    </div>
  );
}
