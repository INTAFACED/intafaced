import * as React from 'react';
import { BRAND_GEOMETRY as G } from './geometry.generated.js';

export type BrandDrawing = 'master' | 'small' | 'micro';

export function brandDrawing(px: number): BrandDrawing {
  return px >= 64 ? 'master' : px >= 24 ? 'small' : 'micro';
}

const MIN_MARK = 16;
const NAME = 'INTAFACED';

type SvgProps = Omit<React.ComponentProps<'svg'>, 'children' | 'viewBox' | 'width' | 'height'>;

function a11y(title: string | undefined): React.ComponentProps<'svg'> {
  return title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true };
}

export function BrandMark({ size = 24, title, className, ...props }: SvgProps & { size?: number; title?: string }) {
  const px = Math.max(MIN_MARK, size);
  return (
    <svg
      data-slot="brand-mark"
      data-drawing={brandDrawing(px)}
      className={className}
      viewBox="0 0 1000 1000"
      width={px}
      height={px}
      fill="currentColor"
      focusable="false"
      {...a11y(title)}
      {...props}
    >
      <path d={G.mark[brandDrawing(px)]} />
    </svg>
  );
}

export function BrandWordmark({ width = 150, title, className, ...props }: SvgProps & { width?: number; title?: string }) {
  const w = Math.max(150, width);
  return (
    <svg
      data-slot="brand-wordmark"
      className={className}
      viewBox={`0 0 ${G.wordmark.width} ${G.wordmark.height}`}
      width={w}
      height={Math.round(((w * G.wordmark.height) / G.wordmark.width) * 100) / 100}
      fill="currentColor"
      focusable="false"
      {...a11y(title)}
      {...props}
    >
      <path d={G.wordmark.d} />
    </svg>
  );
}

type Placement = { x: number; y: number; scale: number };
const place = (p: Placement) => `translate(${p.x} ${p.y}) scale(${p.scale})`;

function minMark(l: { mark: Placement; wordmark: Placement }): number {
  return Math.ceil((150 * 1000 * l.mark.scale) / (G.wordmark.width * l.wordmark.scale));
}

export function BrandLockup({
  layout = 'horizontal',
  size = 24,
  title = NAME,
  className,
  ...props
}: SvgProps & { layout?: 'horizontal' | 'stacked'; size?: number; title?: string }) {
  const kit = layout === 'stacked' ? G.stacked : size >= 64 ? G.horizontal : G.topbar;
  const px = Math.max(layout === 'stacked' ? minMark(kit) : 24, size);
  const drawing = layout === 'stacked' ? brandDrawing(px) : kit.drawing;
  const unit = px / (1000 * kit.mark.scale);
  return (
    <svg
      data-slot="brand-lockup"
      data-layout={layout}
      className={className}
      viewBox={`0 0 ${kit.width} ${kit.height}`}
      width={Math.round(kit.width * unit * 100) / 100}
      height={Math.round(kit.height * unit * 100) / 100}
      fill="currentColor"
      focusable="false"
      {...a11y(title)}
      {...props}
    >
      <path data-part="mark" transform={place(kit.mark)} d={G.mark[drawing]} />
      <path data-part="wordmark" transform={place(kit.wordmark)} d={G.wordmark.d} />
    </svg>
  );
}

const TURNS = [0, 45, 90, 135, 180, 225, 270, 315] as const;

export function BrandIris({
  size = 32,
  mode = 'loop',
  title,
  className,
  ...props
}: SvgProps & { size?: number; mode?: 'loop' | 'open'; title?: string }) {
  const px = Math.max(24, size);
  const blade = G.blade[px >= 64 ? 'master' : 'small'];
  return (
    <svg
      data-slot="brand-iris"
      data-mode={mode}
      className={['brand-iris', className].filter(Boolean).join(' ')}
      viewBox="0 0 1000 1000"
      width={px}
      height={px}
      fill="currentColor"
      focusable="false"
      {...a11y(title)}
      {...props}
    >
      <g className="brand-iris__spin">
        {TURNS.map((turn) => (
          <g key={turn} transform={`rotate(${turn} 500 500)`}>
            <g transform={`translate(${blade.pivotX} ${blade.pivotY})`}>
              <path className="brand-iris__blade" d={blade.d} />
            </g>
          </g>
        ))}
      </g>
    </svg>
  );
}

export function BrandBar({ className }: { className?: string }) {
  return (
    <span data-slot="brand-bar" className={['brand-bar', className].filter(Boolean).join(' ')}>
      <BrandLockup size={24} title="" />
    </span>
  );
}
