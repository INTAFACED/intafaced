import * as React from 'react';
import { clsx } from 'clsx';
import { Popover as PopoverPrimitive } from '@base-ui/react/popover';
import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip';
import { usePortalContainer } from '../../components/portal-container.js';

export function Popover(props: PopoverPrimitive.Root.Props) {
  return <PopoverPrimitive.Root data-slot="popover" {...props} />;
}

export function PopoverTrigger(props: PopoverPrimitive.Trigger.Props) {
  return <PopoverPrimitive.Trigger data-slot="popover-trigger" {...props} />;
}

export type PopoverContentProps = PopoverPrimitive.Popup.Props &
  Pick<PopoverPrimitive.Positioner.Props, 'side' | 'sideOffset' | 'align' | 'alignOffset' | 'anchor' | 'positionMethod'> & {
    size?: 'md' | 'wide';
  };

export function PopoverContent({
  className,
  side = 'bottom',
  sideOffset = 8,
  align = 'center',
  alignOffset = 0,
  anchor,
  positionMethod,
  size = 'md',
  ...props
}: PopoverContentProps) {
  const container = usePortalContainer();
  return (
    <PopoverPrimitive.Portal container={container}>
      <PopoverPrimitive.Positioner
        side={side}
        sideOffset={sideOffset}
        align={align}
        alignOffset={alignOffset}
        anchor={anchor}
        positionMethod={positionMethod}
        className="lt-layer"
      >
        <PopoverPrimitive.Popup data-slot="popover-content" data-size={size} className={clsx('lt-pop', className)} {...props} />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}

export const PopoverClose = PopoverPrimitive.Close;

export function PopoverTitle({ className, ...props }: PopoverPrimitive.Title.Props) {
  return <PopoverPrimitive.Title data-slot="popover-title" className={clsx('lt-pop-title', className)} {...props} />;
}

const TOOLTIP_OPEN_DELAY_MS = 500;
const TOOLTIP_CLOSE_DELAY_MS = 200;

export function TooltipProvider({
  delay = TOOLTIP_OPEN_DELAY_MS,
  closeDelay = TOOLTIP_CLOSE_DELAY_MS,
  ...props
}: TooltipPrimitive.Provider.Props) {
  return <TooltipPrimitive.Provider delay={delay} closeDelay={closeDelay} {...props} />;
}

export function Tooltip(props: TooltipPrimitive.Root.Props) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />;
}

export function TooltipTrigger(props: TooltipPrimitive.Trigger.Props) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

export function TooltipContent({
  className,
  side = 'top',
  sideOffset = 6,
  align = 'center',
  ...props
}: TooltipPrimitive.Popup.Props & Pick<TooltipPrimitive.Positioner.Props, 'side' | 'sideOffset' | 'align'>) {
  const container = usePortalContainer();
  return (
    <TooltipPrimitive.Portal container={container}>
      <TooltipPrimitive.Positioner side={side} sideOffset={sideOffset} align={align} className="lt-layer">
        <TooltipPrimitive.Popup data-slot="tooltip-content" className={clsx('lt-tip', className)} {...props} />
      </TooltipPrimitive.Positioner>
    </TooltipPrimitive.Portal>
  );
}

export function ChartOverlay({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & {
  ref?: React.Ref<HTMLDivElement>;
}) {
  return <div {...props} className={clsx('lt-chart-overlay', className)} />;
}

export type ChartMarkProps = Omit<React.HTMLAttributes<HTMLElement>, 'style'> & {
  kind: 'line' | 'preview' | 'plus' | 'menu' | 'alert';
  y: number;
  x?: number;
  as?: 'div' | 'button';
  disabled?: boolean;
  ref?: React.RefCallback<HTMLElement>;
};

export function ChartMark({ kind, y, x, as = 'div', disabled, className, ref, ...props }: ChartMarkProps) {
  const style: React.CSSProperties = { insetBlockStart: `${y}px`, ...(x === undefined ? {} : { insetInlineStart: `${x}px` }) };
  if (as === 'button')
    return (
      <button
        type="button"
        {...props}
        ref={ref}
        disabled={disabled}
        data-mark={kind}
        className={clsx('lt-chart-mark', className)}
        style={style}
      />
    );
  return <div {...props} ref={ref} data-mark={kind} className={clsx('lt-chart-mark', className)} style={style} />;
}

const SPLIT_BORDER = '8px';

export type SplitGridProps = Omit<React.HTMLAttributes<HTMLDivElement>, 'style'> & {
  cols: readonly number[];
  rows: readonly number[];
  hairline?: boolean;
};

const tracks = (shares: readonly number[], border: string) => (shares.length > 1 ? shares.map((s) => `${s}fr`).join(` ${border} `) : '1fr');

export const SplitGrid = React.forwardRef<HTMLDivElement, SplitGridProps>(function SplitGrid(
  { cols, rows, hairline = false, className, ...props },
  ref,
) {
  const border = hairline ? '1px' : SPLIT_BORDER;
  return (
    <div
      {...props}
      ref={ref}
      className={clsx('lt-split', className)}
      data-hairline={hairline || undefined}
      style={{ gridTemplateColumns: tracks(cols, border), gridTemplateRows: tracks(rows, border) }}
    />
  );
});

export type SplitCellProps = Omit<React.HTMLAttributes<HTMLDivElement>, 'style' | 'hidden'> & {
  col: number;
  row: number;
  whole?: boolean;
  hidden?: boolean;
};

export const SplitCell = React.forwardRef<HTMLDivElement, SplitCellProps>(function SplitCell(
  { col, row, whole = false, hidden = false, className, ...props },
  ref,
) {
  const style: React.CSSProperties = whole
    ? { gridColumn: '1 / -1', gridRow: '1 / -1' }
    : { gridColumn: col * 2 + 1, gridRow: row * 2 + 1, display: hidden ? 'none' : undefined };
  return <div {...props} ref={ref} className={clsx('lt-split-cell', className)} style={style} />;
});

export type SplitBorderProps = Omit<React.HTMLAttributes<HTMLDivElement>, 'style' | 'role' | 'aria-orientation'> & {
  axis: 'cols' | 'rows';
  'aria-label': string;
};

export function SplitBorder({ axis, className, ...props }: SplitBorderProps) {
  const style: React.CSSProperties = axis === 'cols' ? { gridColumn: 2, gridRow: '1 / -1' } : { gridRow: 2, gridColumn: '1 / -1' };
  return (
    <div
      {...props}
      role="separator"
      aria-orientation={axis === 'cols' ? 'vertical' : 'horizontal'}
      data-axis={axis}
      className={clsx('lt-split-border', className)}
      style={style}
    />
  );
}

export function ColumnWidths({ widths }: { widths: readonly (number | undefined)[] }) {
  return (
    <colgroup>
      {widths.map((width, i) => (
        <col key={i} style={width ? { width } : undefined} />
      ))}
    </colgroup>
  );
}
