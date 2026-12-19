import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { baseOf, sharesOf, type Split, type Tree } from '../layouts';

type Axis = Split['axis'];
type Design = { size: string; cells: number };

const DESIGN: Record<Axis, Partial<Record<string, Design>>> = {
  cols: {
    depth: { size: 'var(--ds-track-book)', cells: 4 },
    'order-entry': { size: 'var(--ds-track-ticket)', cells: 4 },
    tape: { size: 'var(--ds-track-tape)', cells: 4 },
  },
  rows: {
    positions: { size: 'var(--ds-track-deck)', cells: 7 },
    orders: { size: 'var(--ds-track-deck)', cells: 7 },
  },
};
const FLEX = 'minmax(0, 1fr)';

const along = (panel: DeskPanel, axis: Axis): number => (axis === 'cols' ? panel.grid.w : panel.grid.h);
const savedPanel = (desk: DeskWorkspaceV2, panel: DeskPanel): DeskPanel => desk.panels.find((one) => one.id === panel.id) ?? panel;

function sized(size: string, panel: DeskPanel, axis: Axis, desk: DeskWorkspaceV2, shipped: number): string {
  const now = along(savedPanel(desk, panel), axis);
  const base = baseOf(desk).panels.find((one) => one.id === panel.id && one.type === panel.type);
  const was = base ? along(base, axis) : shipped;
  return now === was ? size : `calc(${size} * ${now} / ${was})`;
}

function trackOf(tree: Tree, axis: Axis, desk: DeskWorkspaceV2): string | null {
  if (tree.kind === 'panel') {
    const design = DESIGN[axis][tree.panel.type];
    return design ? sized(design.size, tree.panel, axis, desk, design.cells) : null;
  }
  const a = trackOf(tree.a, axis, desk);
  const b = trackOf(tree.b, axis, desk);
  if (a === null || b === null) return null;
  return tree.axis === axis ? `calc(${a} + var(--ds-seam-w) + ${b})` : a;
}

const cellsOf = (tree: Tree, axis: Axis, desk: DeskWorkspaceV2): number =>
  tree.kind === 'panel'
    ? along(savedPanel(desk, tree.panel), axis)
    : tree.axis === axis
      ? cellsOf(tree.a, axis, desk) + cellsOf(tree.b, axis, desk)
      : cellsOf(tree.a, axis, desk);

const isOnly = (tree: Tree, type: string): tree is Extract<Tree, { kind: 'panel' }> => tree.kind === 'panel' && tree.panel.type === type;

type Fixed = 'a' | 'b' | null;

function fixedSide(split: Split, desk: DeskWorkspaceV2): Fixed {
  if (split.axis === 'cols' && isOnly(split.a, 'positions') && isOnly(split.b, 'orders')) return 'a';
  const a = trackOf(split.a, split.axis, desk) !== null;
  const b = trackOf(split.b, split.axis, desk) !== null;
  return a === b ? null : a ? 'a' : 'b';
}

export function tracksOf(split: Split, desk: DeskWorkspaceV2): [number | string, number | string] {
  if (split.axis === 'cols' && isOnly(split.a, 'positions') && isOnly(split.b, 'orders'))
    return [`minmax(0, ${sized('var(--ds-track-positions)', split.a.panel, 'cols', desk, 13)})`, FLEX];
  const side = fixedSide(split, desk);
  if (side === 'a') return [`min(${trackOf(split.a, split.axis, desk)}, 60%)`, FLEX];
  if (side === 'b') return [FLEX, `min(${trackOf(split.b, split.axis, desk)}, 60%)`];
  return sharesOf(split);
}

export function cellPxOf(split: Split, desk: DeskWorkspaceV2, px: { a: number; b: number }): number {
  const { axis } = split;
  const side = fixedSide(split, desk);
  if (side !== null) return px[side] / cellsOf(split[side], axis, desk);
  const [a, b] = sharesOf(split);
  return (px.a + px.b) / (a + b);
}
