import { useResizeObserver } from '../../../../shared/outside';
import { useRef, useState, type RefObject, type ReactNode, type CSSProperties, type KeyboardEventHandler } from 'react';
import { DESK_GRID_STEP, type DeskPanel, type DeskWorkspaceV2 as Desk } from '@intafaced/contracts/desk-layouts-preferences';
import { treeOf, moveBorder, resetBorder, type Tree } from '../perps/layouts';
import { cellsOf, measureRoom, roomyRules, shownIn, type Room } from '../perps/layouts-room';
import type { Axis } from '../perps/layouts-tree';
import { useBorderLabel } from '../perps/frame/Border';
import { useDeskDrag } from '../perps/frame/desk-drag';
import { whole } from './desk-plan';

type Split = Extract<Tree, { kind: 'split' }>;

function splitList(t: Tree | null): Split[] {
  return !t || t.kind === 'panel' ? [] : [t, ...splitList(t.a), ...splitList(t.b)];
}

const share = (cells: number) => `(100% + var(--gap)) * ${cells / 24}`;
const placed = ({ x, y, w, h }: DeskPanel['grid']): CSSProperties => ({
  position: 'absolute',
  insetInlineStart: `calc(${share(x)})`,
  insetBlockStart: `calc(${share(y)})`,
  inlineSize: `calc(${share(w)} - var(--gap))`,
  blockSize: `calc(${share(h)} - var(--gap))`,
});
const trackAt = ({ axis, region: r, at }: Split): CSSProperties => {
  const { insetInlineStart, insetBlockStart, inlineSize, blockSize } = placed(r);
  return axis === 'cols'
    ? { insetInlineStart: `calc(${share(at)})`, insetInlineEnd: 'auto', insetBlockStart, blockSize }
    : { insetBlockStart: `calc(${share(at)})`, insetInlineStart, insetInlineEnd: 'auto', inlineSize };
};

interface SurfaceProps {
  desk: Desk;
  template?: Desk;
  commit: (d: Desk) => void;
  focus?: string;
  dismiss?: () => void;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  stage: RefObject<HTMLDivElement | null>;
  children: (panel: DeskPanel, box: CSSProperties, compact: boolean, current: Desk) => ReactNode;
  className?: string;
}

export function DeskSurface({
  desk: saved,
  template,
  commit,
  focus = '',
  dismiss,
  onKeyDown,
  stage,
  children,
  className = '',
}: SurfaceProps) {
  const [ghost, preview] = useState<Desk | null>(null);
  const [{ width, height }, measure] = useState<Room>({ width: 0, height: 0 });
  useResizeObserver(stage, () => {
    const el = stage.current;
    if (el) measure({ width: el.clientWidth, height: el.clientHeight });
  });
  const { drag } = useDeskDrag();
  const full = whole(saved);
  const measured = width > 0 && height > 0;
  const fitted = measured ? shownIn(saved, { width, height }) : saved;
  const compact = fitted === null && !focus;
  const desk = fitted ?? saved;
  const current = ghost ?? drag?.preview ?? desk;
  const panels = current.panels.filter((p) => full || p.type !== 'order-entry');
  const single = panels.filter((p) => p.type === 'chart').length === 1;
  const sequence = compact ? [...panels].sort((a, b) => a.grid.y - b.grid.y || a.grid.x - b.grid.x) : panels;

  function boxOf({ id, grid }: DeskPanel): CSSProperties {
    if (compact) return {};
    if (focus) return { gridArea: '1 / 1 / -1 / -1', display: focus === id ? 'flex' : 'none' };
    return drag?.panel === id ? { ...placed(grid), opacity: 0.45 } : placed(grid);
  }

  return (
    <div
      className={'sm-canvas ' + className + (compact ? ' reflow' : '')}
      data-chart-ticket={(compact && single && panels.some((p) => p.type === 'order-entry')) || undefined}
      ref={stage}
      onKeyDown={onKeyDown}
      data-testid={className ? 'perps-frame' : undefined}
    >
      {sequence.map((p) => children(p, boxOf(p), compact, current))}
      {focus || compact || drag
        ? null
        : splitList(treeOf(desk)).map((split) => (
            <Divider
              key={split.path}
              split={split}
              at={ghost ? edgeOf(ghost, desk, split) : split.at}
              desk={desk}
              template={template}
              stage={stage}
              preview={preview}
              commit={commit}
              dismiss={dismiss}
            />
          ))}
    </div>
  );
}

function edgeOf(ghost: Desk, desk: Desk, split: Split): number {
  const col = split.axis === 'cols';
  const { x, y, w, h } = split.region;
  const starts = desk.panels.find(({ grid: g }) =>
    col ? g.x === split.at && g.y >= y && g.y < y + h : g.y === split.at && g.x >= x && g.x < x + w,
  );
  const now = ghost.panels.find((p) => p.id === starts?.id)?.grid;
  return now ? (col ? now.x : now.y) : split.at;
}

const SNAP_PX = 6;
const KEY_PX = 24;

function Divider({
  split,
  at,
  desk,
  template,
  stage,
  preview,
  commit,
  dismiss,
}: {
  split: Split;
  at: number;
  desk: Desk;
  template: Desk | undefined;
  stage: RefObject<HTMLDivElement | null>;
  preview: (d: Desk | null) => void;
  commit: (d: Desk) => void;
  dismiss: (() => void) | undefined;
}) {
  const label = useBorderLabel(desk, split);
  const from = useRef<{ pointer: number; at: number } | null>(null);
  const { path, axis } = split;
  const col = axis === 'cols';
  const along = (e: React.PointerEvent) => (col ? e.clientX : e.clientY);
  const cells = (px: number) => cellsOf(px, measureRoom(stage.current), axis) - cellsOf(0, measureRoom(stage.current), axis);
  const resize = (to: number) => {
    const { least } = roomyRules(desk, measureRoom(stage.current));
    return moveBorder(desk, path, to, (p) => least(p, axis as Axis), DESK_GRID_STEP);
  };
  const snapped = (to: number) => {
    const edges = [desk, template].flatMap((one) => splitList(one ? treeOf(one) : null)).filter((one) => one.axis === axis);
    const near = edges.map((one) => one.at).sort((a, b) => Math.abs(a - to) - Math.abs(b - to))[0];
    return near !== undefined && Math.abs(near - to) <= cells(SNAP_PX) ? near : to;
  };
  const pointed = (e: React.PointerEvent) => {
    const start = from.current;
    if (!start) return desk;
    const rtl = col && getComputedStyle(e.currentTarget).direction === 'rtl';
    const moved = cells(along(e) - start.pointer);
    return resize(snapped(start.at + (rtl ? -moved : moved)));
  };
  const end = (e: React.PointerEvent | React.KeyboardEvent, next: Desk | null) => {
    if (!from.current) return;
    from.current = null;
    if ('pointerId' in e && e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    preview(null);
    if (next && next !== desk) commit(next);
  };
  return (
    <div className={'sm-track ' + axis} style={trackAt({ ...split, at })}>
      <div
        role="separator"
        tabIndex={0}
        aria-label={label}
        aria-orientation={col ? 'vertical' : 'horizontal'}
        aria-valuenow={Math.round(at * 100) / 100}
        aria-valuemin={0}
        aria-valuemax={24}
        className={'sm-divider ' + axis}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0) return;
          e.preventDefault();
          e.currentTarget.focus({ preventScroll: true });
          from.current = { pointer: along(e), at: split.at };
          e.currentTarget.setPointerCapture(e.pointerId);
          dismiss?.();
        }}
        onPointerMove={(e) => {
          if (from.current) preview(pointed(e));
        }}
        onPointerUp={(e) => end(e, pointed(e))}
        onPointerCancel={(e) => end(e, null)}
        onDoubleClick={template ? () => commit(resetBorder(desk, path, template)) : undefined}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && from.current) {
            e.preventDefault();
            e.stopPropagation();
            return end(e, null);
          }
          if (e.altKey || e.ctrlKey || e.metaKey) return;
          const delta = (col ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']).indexOf(e.key);
          if (delta < 0) return;
          e.preventDefault();
          e.stopPropagation();
          const right = col && getComputedStyle(e.currentTarget).direction === 'rtl' ? -1 : 1;
          commit(resize(split.at + (delta ? right : -right) * cells(KEY_PX)));
        }}
      />
    </div>
  );
}
