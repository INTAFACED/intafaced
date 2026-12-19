import { useRef } from 'react';
import { SplitBorder } from '@intafaced/ui/lit';
import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { perpsCopy } from '../copy';
import { leastCellsAt, moveSplit, resetBorder, sharesOf, treeOf, type Split, type Tree } from '../layouts';
import { deskAsDrawn, type DeskMode } from './desk-fold';
import { cellPxOf, tracksOf } from './desk-tracks';
import { usePanelName } from './panel-names';

function useBorderLabel(desk: DeskWorkspaceV2, split: Split): string {
  const { t } = perpsCopy.useCopy();
  const first = (tree: Tree, end: boolean): DeskPanel => (tree.kind === 'panel' ? tree.panel : first(end ? tree.b : tree.a, end));
  const before = first(split.a, true);
  const after = first(split.b, false);
  const nameBefore = usePanelName(desk, before);
  const nameAfter = usePanelName(desk, after);
  const only = (tree: Tree, types: readonly string[]): boolean =>
    tree.kind === 'panel' ? types.includes(tree.panel.type) : only(tree.a, types) && only(tree.b, types);
  const lists = ['orders', 'positions'];
  if (split.axis === 'cols' && only(split.b, ['order-entry', ...lists]) && !only(split.a, lists)) return t('Ticket border');
  if (split.axis === 'cols' && only(split.a, ['account', 'watchlist'])) return t('Markets border');
  if (split.axis === 'rows' && before.type === 'chart' && after.type === 'positions' && split.a.kind === 'panel') return t('Chart border');
  return t('Border between', { before: nameBefore, after: nameAfter });
}

function drawSplits(room: HTMLElement | null, desk: DeskWorkspaceV2, mode: DeskMode): boolean {
  let drawn = true;
  const walk = (tree: Tree | null) => {
    if (!tree || tree.kind !== 'split') return;
    const grid = room?.querySelector<HTMLElement>(`[data-split="${CSS.escape(tree.path)}"]`);
    if (!grid) drawn = false;
    else {
      const tracks = tracksOf(tree, desk)
        .map((track) => (typeof track === 'number' ? `${track}fr` : track))
        .join(' 1px ');
      const prop = tree.axis === 'cols' ? 'gridTemplateColumns' : 'gridTemplateRows';
      if (grid.style[prop] !== tracks) grid.style[prop] = tracks;
    }
    walk(tree.a);
    walk(tree.b);
  };
  walk(treeOf(deskAsDrawn(desk, mode)));
  return drawn;
}

function measured(grid: Element | null, split: Split, desk: DeskWorkspaceV2): { cellPx: number; least: (panel: DeskPanel) => number } {
  const along = (el: Element | undefined | null) => {
    const box = el?.getBoundingClientRect();
    return box ? (split.axis === 'cols' ? box.width : box.height) : 0;
  };
  const cells = grid ? [...grid.children].filter((el) => !el.matches('[role="separator"]')) : [];
  const cellPx = cellPxOf(split, desk, { a: along(cells[0]), b: along(cells[1]) });
  const least = leastBeside(grid, split.axis, cellPx);
  return { cellPx, least };
}

function leastBeside(grid: Element | null, axis: 'cols' | 'rows', cellPx: number) {
  if (axis !== 'cols' || !grid || typeof window === 'undefined') return leastCellsAt(0, () => 0);
  const style = getComputedStyle(grid);
  const px = (property: string) => {
    const value = style.getPropertyValue(property).trim();
    return value.endsWith('px') ? Number.parseFloat(value) : 0;
  };
  const widthOf = (panel: DeskPanel) => grid.querySelector(`[data-panel="${CSS.escape(panel.id)}"]`)?.getBoundingClientRect().width ?? null;
  return leastCellsAt(cellPx, px, widthOf);
}

type BorderDrag = {
  from: number;
  at: number;
  cellPx: number;
  start: DeskWorkspaceV2;
  desk: DeskWorkspaceV2;
  moved: boolean;
  kept: boolean;
  room: HTMLElement | null;
  least: (panel: DeskPanel) => number;
};

export function Border({
  split,
  desk,
  mode,
  setDesk,
  settle,
}: {
  split: Split;
  desk: DeskWorkspaceV2;
  mode: DeskMode;
  setDesk: (next: DeskWorkspaceV2) => void;
  settle: (next: DeskWorkspaceV2) => void;
}) {
  const label = useBorderLabel(desk, split);
  const held = useRef<BorderDrag | null>(null);
  const axis = split.axis;
  const along = (e: React.PointerEvent) => (axis === 'cols' ? e.clientX : e.clientY);
  const [a, b] = sharesOf(split);
  const span = a + b;
  const from = split.at - a;
  const percent = (at: number) => Math.round(((at - from) / span) * 100);
  const furthest = (to: number) => {
    const moved = treeOf(deskAsDrawn(moveSplit(desk, split, to), mode));
    const find = (tree: Tree | null): Split | null =>
      !tree || tree.kind === 'panel'
        ? null
        : tree.path === split.path
          ? tree
          : find(split.path.startsWith(`${tree.path}a`) ? tree.a : tree.b);
    return find(moved)?.at ?? split.at;
  };
  return (
    <SplitBorder
      axis={axis}
      aria-label={label}
      aria-valuenow={percent(split.at)}
      aria-valuemin={percent(furthest(0))}
      aria-valuemax={percent(furthest(from + span))}
      tabIndex={0}
      data-path={split.path}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture?.(e.pointerId);
        held.current = {
          from: along(e),
          at: split.at,
          start: desk,
          desk,
          moved: false,
          kept: false,
          room: e.currentTarget.closest<HTMLElement>('.pd-room'),
          ...measured(e.currentTarget.parentElement, split, desk),
        };
      }}
      onPointerMove={(e) => {
        const d = held.current;
        if (!d || !(d.cellPx > 0)) return;
        const next = moveSplit(desk, split, d.at + (along(e) - d.from) / d.cellPx, d.least);
        if (next === d.desk) return;
        d.desk = next;
        d.moved = true;
        if (drawSplits(d.room, next, mode)) return;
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
        else if (d?.moved) drawSplits(d.room, desk, mode);
      }}
      onDoubleClick={() => settle(resetBorder(desk, split.path, (one) => deskAsDrawn(one, mode)))}
      onKeyDown={(e) => {
        const back = axis === 'cols' ? 'ArrowLeft' : 'ArrowUp';
        const on = axis === 'cols' ? 'ArrowRight' : 'ArrowDown';
        const shortcut = e.altKey || e.ctrlKey || e.metaKey;
        if ((e.key !== back && e.key !== on) || shortcut) return;
        e.preventDefault();
        settle(moveSplit(desk, split, split.at + (e.key === on ? 1 : -1), measured(e.currentTarget.parentElement, split, desk).least));
      }}
    />
  );
}
