import { useResizeObserver } from '../../../../shared/outside';
import { useRef, useState, type RefObject, type ReactNode, type CSSProperties, type KeyboardEventHandler } from 'react';
import type { DeskPanel, DeskWorkspaceV2 as Desk } from '@intafaced/contracts/desk-layouts-preferences';
import { treeOf, moveBorder, resetBorder, type Tree } from '../perps/layouts';
import { whole } from './desk-plan';

function splitList(t: Tree | null): Extract<Tree, { kind: 'split' }>[] {
  return !t || t.kind === 'panel' ? [] : [t, ...splitList(t.a), ...splitList(t.b)];
}

interface SurfaceProps {
  desk: Desk;
  template?: Desk;
  fitTrade?: ((width: number) => Desk) | undefined;
  commit: (d: Desk) => void;
  focus?: string;
  dismiss?: () => void;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  stage: RefObject<HTMLDivElement | null>;
  labels: readonly [string, string];
  children: (panel: DeskPanel, box: CSSProperties, compact: boolean, current: Desk) => ReactNode;
  className?: string;
}
export function DeskSurface({
  desk,
  template,
  fitTrade,
  commit,
  focus = '',
  dismiss,
  onKeyDown,
  stage,
  labels,
  children,
  className = '',
}: SurfaceProps) {
  const dragFrom = useRef(0);
  const [ghost, preview] = useState<Desk | null>(null);
  const [{ w, h }, measure] = useState({ w: 0, h: 0 });
  useResizeObserver(stage, () => {
    const el = stage.current;
    if (el) measure({ w: el.clientWidth, h: el.clientHeight });
  });
  const full = whole(desk);
  const current = ghost || desk;

  const panels = current.panels.filter((p) => full || p.type !== 'order-entry');
  const splits = splitList(treeOf(desk));
  const single = panels.filter((p) => p.type === 'chart').length === 1;
  function minimum(p: DeskPanel, cols: boolean) {
    if (p.type === 'order-entry') return cols ? 255 : 330;
    if (cols) return p.type === 'chart' ? 228 : p.type === 'depth' || p.type === 'tape' ? 172 : 182;
    return 146;
  }
  const tooSmall = (p: DeskPanel) => (p.grid.w * w) / 24 < minimum(p, true) || (p.grid.h * h) / 24 < minimum(p, false);
  const compact = w > 0 && h > 0 && !focus && panels.some(tooSmall);
  // Borrow only the narrower preset's geometry. Keep every saved panel mounted, including the unsent order.
  const fit = compact && fitTrade?.(w).panels;
  const primary =
    fit && !fit.some(tooSmall) && fit.every((slot) => panels.some((p) => p.id === slot.id && p.type === slot.type))
      ? new Map(fit.map((p) => [p.id, p.grid]))
      : null;
  const sequence = compact
    ? [...panels].sort((a, b) => {
        const left = primary?.get(a.id),
          right = primary?.get(b.id);
        if (left && right) return left.y - right.y || left.x - right.x;
        return Number(!!right) - Number(!!left) || a.grid.y - b.grid.y || a.grid.x - b.grid.x;
      })
    : panels;
  const least = (cols: boolean, p: DeskPanel) =>
    Math.ceil(
      (24 * (cols && single && p.type === 'chart' ? 448 : minimum(p, cols))) /
        ((cols ? stage.current?.clientWidth : stage.current?.clientHeight) || (cols ? window.innerWidth : window.innerHeight)),
    );

  return (
    <div
      className={'sm-canvas ' + className + (primary ? ' sm-overflow' : compact ? ' reflow' : '')}
      ref={stage}
      onKeyDown={onKeyDown}
      data-testid={className ? 'perps-frame' : undefined}
    >
      {sequence.map((p) => {
        const g = compact ? primary?.get(p.id) : p.grid,
          id = p.id;
        const box = !g
          ? primary
            ? { gridColumn: 'span ' + (w >= 1700 ? 6 : w >= 1200 ? 8 : 12) }
            : {}
          : focus
            ? { gridArea: '1 / 1 / -1 / -1', display: focus === id ? 'flex' : 'none' }
            : { gridArea: [g.y + 1, g.x + 1, g.y + g.h + 1, g.x + g.w + 1].join(' / ') };

        return children(p, box, compact, current);
      })}
      {!focus &&
        !compact &&
        splits.map(({ path, axis, region: r, at }) => {
          const col = axis === 'cols';
          const resize = (v: number) => moveBorder(desk, path, v, (p) => least(col, p));
          const along = (e: React.PointerEvent) => (col ? e.clientX : e.clientY);
          const pointer = (e: React.PointerEvent) => {
            const room = stage.current!;
            const size = col ? room.clientWidth : room.clientHeight;
            return resize(at + (24 * (along(e) - dragFrom.current)) / size);
          };
          return (
            <div
              key={path}
              className={'sm-track ' + axis}
              style={
                col
                  ? { gridColumn: at + 1, gridRow: [r.y + 1, r.y + r.h + 1].join(' / ') }
                  : { gridRow: at + 1, gridColumn: [r.x + 1, r.x + r.w + 1].join(' / ') }
              }
            >
              <div
                role="separator"
                tabIndex={0}
                aria-label={labels[col ? 0 : 1]}
                aria-orientation={col ? 'vertical' : 'horizontal'}
                aria-valuenow={at}
                aria-valuemax={24}
                className={'sm-divider ' + axis}
                onPointerDown={(e) => {
                  if (!e.isPrimary || e.button !== 0) return;
                  e.preventDefault();
                  e.currentTarget.focus({ preventScroll: true });
                  dragFrom.current = along(e);
                  e.currentTarget.setPointerCapture(e.pointerId);
                  dismiss?.();
                }}
                onPointerMove={(e) => {
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) preview(pointer(e));
                }}
                onPointerUp={(e) => {
                  if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                  preview(null);
                  commit(pointer(e));
                }}
                onPointerCancel={() => preview(null)}
                onDoubleClick={template ? () => commit(resetBorder(desk, path, template)) : undefined}
                onKeyDown={(e) => {
                  if (e.altKey || e.ctrlKey || e.metaKey) return;
                  const delta = (col ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']).indexOf(e.key);
                  if (delta >= 0) {
                    e.preventDefault();
                    e.stopPropagation();
                    commit(resize(at + (delta ? 1 : -1)));
                  }
                }}
              />
            </div>
          );
        })}
    </div>
  );
}
