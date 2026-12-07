import { useRef } from 'react';
import { SplitBorder } from '@intafaced/ui/lit';
import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { perpsCopy } from '../copy';
import { leastCellsAt, MIN_CELLS, moveBorder, resetBorder, sharesOf, treeOf, type Tree } from '../layouts';
import { usePanelName } from './panel-names';

/** The border's spoken name: the order column, the markets column, the chart over the positions, else its two panels'. */
function useBorderLabel(desk: DeskWorkspaceV2, split: Extract<Tree, { kind: 'split' }>): string {
  const { t } = perpsCopy.useCopy();
  const first = (tree: Tree, end: boolean): DeskPanel => (tree.kind === 'panel' ? tree.panel : first(end ? tree.b : tree.a, end));
  const before = first(split.a, true);
  const after = first(split.b, false);
  const nameBefore = usePanelName(desk, before);
  const nameAfter = usePanelName(desk, after);
  const only = (tree: Tree, types: readonly string[]): boolean =>
    tree.kind === 'panel' ? types.includes(tree.panel.type) : only(tree.a, types) && only(tree.b, types);
  if (split.axis === 'cols' && only(split.b, ['order-entry', 'orders', 'positions'])) return t('Ticket border');
  if (split.axis === 'cols' && only(split.a, ['account', 'watchlist'])) return t('Markets border');
  if (split.axis === 'rows' && before.type === 'chart' && after.type === 'positions' && split.a.kind === 'panel') return t('Chart border');
  return t('Border between', { before: nameBefore, after: nameAfter });
}

/**
 * Draws each split of `desk` onto its grid in `room` as Node's hairline SplitGrid draws it (b2-controls.tsx `tracks`,
 * a 1px border), without a render; false when a split has no grid there (the tree changed shape).
 */
function drawSplits(room: HTMLElement | null, desk: DeskWorkspaceV2): boolean {
  let drawn = true;
  const walk = (tree: Tree | null) => {
    if (!tree || tree.kind !== 'split') return;
    const grid = room?.querySelector<HTMLElement>(`[data-split="${CSS.escape(tree.path)}"]`);
    if (!grid) drawn = false;
    else {
      const tracks = sharesOf(tree)
        .map((share) => `${share}fr`)
        .join(' 1px ');
      const prop = tree.axis === 'cols' ? 'gridTemplateColumns' : 'gridTemplateRows';
      if (grid.style[prop] !== tracks) grid.style[prop] = tracks;
    }
    walk(tree.a);
    walk(tree.b);
  };
  walk(treeOf(desk));
  return drawn;
}

/**
 * The least each panel keeps beside a column border drawn in `grid`, `span` grid cells across: its least width
 * (`LEAST_PANEL_PROPERTY`, a length frame.css sets, read in pixels from the grid itself) in this window's cells; beside a
 * row border, `MIN_CELLS`.
 */
function leastBeside(grid: Element | null, axis: 'cols' | 'rows', span: number) {
  if (axis !== 'cols' || !grid || typeof window === 'undefined') return leastCellsAt(0, () => 0);
  const style = getComputedStyle(grid);
  const px = (property: string) => {
    const value = style.getPropertyValue(property).trim();
    return value.endsWith('px') ? Number.parseFloat(value) : 0;
  };
  return leastCellsAt(grid.getBoundingClientRect().width / span, px);
}

/** A border's drag: where it was pressed, the split's place then, the grid's size, the desk it draws and the room it draws in. */
type BorderDrag = {
  from: number;
  at: number;
  size: number;
  start: DeskWorkspaceV2;
  desk: DeskWorkspaceV2;
  moved: boolean;
  kept: boolean;
  room: HTMLElement | null;
  least: (panel: DeskPanel) => number;
};

/**
 * A border between two parts: dragged with the pointer or moved with the arrow keys, a grid step at a time, as far as
 * each panel keeps its least size; a double click puts it back where the layout's preset has it. A drag draws the panels'
 * sizes straight onto their grids as the pointer moves and keeps the layout once, when it is let go; a drag cancelled puts
 * back what was there.
 */
export function Border({
  split,
  desk,
  setDesk,
  settle,
}: {
  split: Extract<Tree, { kind: 'split' }>;
  desk: DeskWorkspaceV2;
  setDesk: (next: DeskWorkspaceV2) => void;
  /** A border let go, put back or moved by a key: the panels settle into their new sizes (never while the pointer is down). */
  settle: (next: DeskWorkspaceV2) => void;
}) {
  const label = useBorderLabel(desk, split);
  const held = useRef<BorderDrag | null>(null);
  const axis = split.axis;
  const along = (e: React.PointerEvent) => (axis === 'cols' ? e.clientX : e.clientY);
  const [a, b] = sharesOf(split);
  const span = a + b;
  return (
    <SplitBorder
      axis={axis}
      aria-label={label}
      aria-valuenow={Math.round((a / span) * 100)}
      aria-valuemin={Math.round((MIN_CELLS / span) * 100)}
      aria-valuemax={Math.round(((span - MIN_CELLS) / span) * 100)}
      tabIndex={0}
      data-path={split.path}
      onPointerDown={(e) => {
        const box = e.currentTarget.parentElement?.getBoundingClientRect();
        e.currentTarget.setPointerCapture?.(e.pointerId);
        held.current = {
          from: along(e),
          at: split.at,
          size: box ? (axis === 'cols' ? box.width : box.height) : 0,
          start: desk,
          desk,
          moved: false,
          kept: false,
          room: e.currentTarget.closest<HTMLElement>('.pd-room'),
          least: leastBeside(e.currentTarget.parentElement, axis, span),
        };
      }}
      onPointerMove={(e) => {
        const d = held.current;
        if (!d || !(d.size > 0)) return;
        const next = moveBorder(desk, split.path, d.at + ((along(e) - d.from) / d.size) * span, d.least);
        if (next === d.desk) return;
        d.desk = next;
        d.moved = true;
        if (drawSplits(d.room, next)) return;
        d.kept = true;
        setDesk(next);
      }}
      onPointerUp={() => {
        const d = held.current;
        held.current = null;
        if (d?.moved) settle(d.desk);
      }}
      onPointerCancel={() => {
        const d = held.current;
        held.current = null;
        if (d?.kept) setDesk(d.start);
        else if (d?.moved) drawSplits(d.room, desk);
      }}
      onDoubleClick={() => settle(resetBorder(desk, split.path))}
      onKeyDown={(e) => {
        const back = axis === 'cols' ? 'ArrowLeft' : 'ArrowUp';
        const on = axis === 'cols' ? 'ArrowRight' : 'ArrowDown';
        const shortcut = e.altKey || e.ctrlKey || e.metaKey;
        if ((e.key !== back && e.key !== on) || shortcut) return;
        e.preventDefault();
        const least = leastBeside(e.currentTarget.parentElement, axis, span);
        settle(moveBorder(desk, split.path, split.at + (e.key === on ? 1 : -1), least));
      }}
    />
  );
}
