import { useState, useLayoutEffect, type RefObject, type ReactNode, type CSSProperties, type KeyboardEventHandler } from 'react';
import type { DeskPanel, DeskWorkspaceV2 as Desk } from '@intafaced/contracts/desk-layouts-preferences';
import { treeOf, moveBorder, type Tree } from '../perps/layouts';
import { whole } from './desk-plan';

function splitList(t: Tree | null): Extract<Tree, { kind: 'split' }>[] {
  return !t || t.kind === 'panel' ? [] : [t, ...splitList(t.a), ...splitList(t.b)];
}
const percent = (n: number) => (n / 24) * 100 + '%';

interface SurfaceProps {
  desk: Desk;
  commit: (d: Desk) => void;
  focus?: string;
  dismiss?: () => void;
  onKeyDown?: KeyboardEventHandler<HTMLDivElement>;
  stage: RefObject<HTMLDivElement | null>;
  labels: readonly [string, string];
  children: (panel: DeskPanel, box: CSSProperties, compact: boolean, current: Desk) => ReactNode;
  className?: string;
}
export function DeskSurface({ desk, commit, focus = '', dismiss, onKeyDown, stage, labels, children, className = '' }: SurfaceProps) {
  const [ghost, preview] = useState<Desk | null>(null);
  const [{ w, h }, measure] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = stage.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) measure({ w: entry.contentRect.width, h: entry.contentRect.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [stage]);
  const full = whole(desk);
  const current = ghost || desk;

  const panels = current.panels.filter((p) => full || p.type !== 'order-entry');
  const splits = splitList(treeOf(desk));
  // On small windows reflow locally without replacing the saved desktop geometry.
  function minimum(p: DeskPanel, cols: boolean) {
    if (p.type === 'order-entry') return cols ? 255 : 330;
    if (cols) return p.type === 'chart' ? 228 : p.type === 'depth' || p.type === 'tape' ? 172 : 182;
    return 146;
  }
  const compact =
    w > 0 && h > 0 && !focus && panels.some((p) => (p.grid.w * w) / 24 < minimum(p, true) || (p.grid.h * h) / 24 < minimum(p, false));
  const sequence = compact ? [...panels].sort((a, b) => a.grid.y - b.grid.y || a.grid.x - b.grid.x) : panels;
  const least = (cols: boolean, p: DeskPanel) =>
    Math.ceil((24 * minimum(p, cols)) / Math.max(1, (cols ? stage.current?.clientWidth : stage.current?.clientHeight) || 1));

  return (
    <div
      className={'sm-canvas ' + className + (compact ? ' reflow' : '')}
      ref={stage}
      onKeyDown={onKeyDown}
      data-testid={className ? 'perps-frame' : undefined}
    >
      {sequence.map((p) => {
        const g = p.grid,
          id = p.id;
        const box = compact
          ? {}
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
          const pointer = (e: React.PointerEvent) => {
            const rect = stage.current!.getBoundingClientRect();
            return resize(24 * (col ? (e.clientX - rect.x) / rect.width : (e.clientY - rect.y) / rect.height));
          };
          return (
            <div
              key={path}
              role="separator"
              tabIndex={0}
              aria-label={labels[col ? 0 : 1]}
              aria-orientation={col ? 'vertical' : 'horizontal'}
              aria-valuenow={at}
              aria-valuemax={24}
              className={'sm-divider ' + axis}
              style={
                col
                  ? { left: percent(at), top: percent(r.y), height: percent(r.h) }
                  : { top: percent(at), left: percent(r.x), width: percent(r.w) }
              }
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                dismiss?.();
              }}
              onPointerMove={(e) => {
                if (e.currentTarget.hasPointerCapture(e.pointerId)) preview(pointer(e));
              }}
              onPointerUp={(e) => {
                preview(null);
                commit(pointer(e));
              }}
              onPointerCancel={() => preview(null)}
              onKeyDown={(e) => {
                const delta = (col ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']).indexOf(e.key);
                if (delta >= 0) {
                  e.preventDefault();
                  e.stopPropagation();
                  commit(resize(at + (delta ? 1 : -1)));
                }
              }}
            />
          );
        })}
    </div>
  );
}
