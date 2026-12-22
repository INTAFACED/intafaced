import { DESK_GRID_COLUMNS, DESK_PERP_ROWS, type DeskPanel } from '@intafaced/contracts/desk-layouts-preferences';

export type Grid = DeskPanel['grid'];
export type Axis = 'cols' | 'rows';
export type Side = 'start' | 'end' | 'top' | 'bottom';
export type Split = { kind: 'split'; axis: Axis; region: Grid; at: number; a: Tree; b: Tree; path: string };
export type Tree = { kind: 'panel'; panel: DeskPanel } | Split;
export type Rules = { least: (panel: DeskPanel, axis: Axis) => number; step: number };
export type Spot = { beside: readonly string[]; side: Side; atMost?: 'half' | 'all' };

export const MIN_CELLS = 3;
export const WHOLE_CELLS: Rules = { least: () => MIN_CELLS, step: 1 };
const WHOLE_DESK: Grid = { x: 0, y: 0, w: DESK_GRID_COLUMNS, h: DESK_PERP_ROWS };

export const isBelow = (panel: DeskPanel) => panel.grid.y >= DESK_PERP_ROWS;
export const sameGrid = (a: Grid, b: Grid) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
export const startOf = (grid: Grid, axis: Axis) => (axis === 'cols' ? grid.x : grid.y);
export const sizeOf = (grid: Grid, axis: Axis) => (axis === 'cols' ? grid.w : grid.h);
export const axisOf = (side: Side): Axis => (side === 'start' || side === 'end' ? 'cols' : 'rows');
const isFirst = (side: Side) => side === 'start' || side === 'top';
const endOf = (grid: Grid, axis: Axis) => startOf(grid, axis) + sizeOf(grid, axis);
const span = (grid: Grid, axis: Axis, start: number, size: number): Grid =>
  axis === 'cols' ? { ...grid, x: start, w: size } : { ...grid, y: start, h: size };
const cutAt = (grid: Grid, axis: Axis, at: number): [Grid, Grid] => [
  span(grid, axis, startOf(grid, axis), at - startOf(grid, axis)),
  span(grid, axis, at, endOf(grid, axis) - at),
];

export function treeOfPanels(panels: readonly DeskPanel[], region: Grid = WHOLE_DESK, path = ''): Tree | null {
  if (panels.length === 0) return null;
  if (panels.length === 1) return sameGrid(panels[0]!.grid, region) ? { kind: 'panel', panel: panels[0]! } : null;
  for (const axis of ['cols', 'rows'] as const) {
    const edges = [...new Set(panels.map((p) => startOf(p.grid, axis)))].filter((at) => at > startOf(region, axis)).sort((a, b) => b - a);
    for (const at of edges) {
      const before = panels.filter((p) => endOf(p.grid, axis) <= at);
      const after = panels.filter((p) => startOf(p.grid, axis) >= at);
      if (before.length + after.length !== panels.length) continue;
      const [first, second] = cutAt(region, axis, at);
      const a = treeOfPanels(before, first, `${path}a`);
      const b = treeOfPanels(after, second, `${path}b`);
      return a && b ? { kind: 'split', axis, region, at, a, b, path } : null;
    }
  }
  return null;
}

export const panelsIn = (tree: Tree): DeskPanel[] => (tree.kind === 'panel' ? [tree.panel] : [...panelsIn(tree.a), ...panelsIn(tree.b)]);
export const regionOf = (tree: Tree): Grid => (tree.kind === 'panel' ? tree.panel.grid : tree.region);
const partsOf = (tree: Tree): Tree[] => (tree.kind === 'panel' ? [tree] : [tree, ...partsOf(tree.a), ...partsOf(tree.b)]);

export const groupsOf = (tree: Tree): { ids: string[]; region: Grid }[] =>
  partsOf(tree).map((part) => ({ ids: panelsIn(part).map((p) => p.id), region: regionOf(part) }));

function leastOf(tree: Tree, axis: Axis, rules: Rules): number {
  if (tree.kind === 'panel') return Math.ceil(rules.least(tree.panel, axis) / rules.step) * rules.step;
  const [a, b] = [leastOf(tree.a, axis, rules), leastOf(tree.b, axis, rules)];
  return tree.axis === axis ? a + b : Math.max(a, b);
}

const toStep = (value: number, step: number) => Math.round(value / step) * step;
const between = (low: number, value: number, high: number) => Math.min(high, Math.max(low, value));

export function fitTree(tree: Tree, rules: Rules, region: Grid = WHOLE_DESK): DeskPanel[] | null {
  if (tree.kind === 'panel') {
    const fits = (['cols', 'rows'] as const).every((axis) => sizeOf(region, axis) >= leastOf(tree, axis, rules));
    return fits ? [{ ...tree.panel, grid: region }] : null;
  }
  const low = startOf(region, tree.axis) + leastOf(tree.a, tree.axis, rules);
  const high = endOf(region, tree.axis) - leastOf(tree.b, tree.axis, rules);
  if (low > high) return null;
  const [first, second] = cutAt(region, tree.axis, between(low, toStep(tree.at, rules.step), high));
  const a = fitTree(tree.a, rules, first);
  const b = a && fitTree(tree.b, rules, second);
  return a && b ? [...a, ...b] : null;
}

function scaled(tree: Tree, region: Grid, axis: Axis): Tree {
  if (tree.kind === 'panel') return { ...tree, panel: { ...tree.panel, grid: region } };
  const share = (tree.at - startOf(tree.region, tree.axis)) / sizeOf(tree.region, tree.axis);
  const at = tree.axis === axis ? startOf(region, axis) + share * sizeOf(region, axis) : tree.at;
  const [first, second] = cutAt(region, tree.axis, at);
  return { ...tree, region, at, a: scaled(tree.a, first, axis), b: scaled(tree.b, second, axis) };
}

const nearOf = (split: Split, first: boolean) => (first ? split.a : split.b);
const farOf = (split: Split, first: boolean) => (first ? split.b : split.a);
const hasChart = (tree: Tree) => panelsIn(tree).some((p) => p.type === 'chart');
const nearGives = (split: Split, first: boolean) => hasChart(nearOf(split, first)) || !hasChart(farOf(split, first));

function giving(tree: Tree, axis: Axis, first: boolean): DeskPanel[] {
  if (tree.kind === 'panel') return [tree.panel];
  if (tree.axis !== axis) return [...giving(tree.a, axis, first), ...giving(tree.b, axis, first)];
  return giving(nearGives(tree, first) ? nearOf(tree, first) : farOf(tree, first), axis, first);
}

function shifted(tree: Tree, axis: Axis, by: number): Tree {
  const move = (grid: Grid) => span(grid, axis, startOf(grid, axis) + by, sizeOf(grid, axis));
  if (tree.kind === 'panel') return { ...tree, panel: { ...tree.panel, grid: move(tree.panel.grid) } };
  const at = tree.axis === axis ? tree.at + by : tree.at;
  return { ...tree, region: move(tree.region), at, a: shifted(tree.a, axis, by), b: shifted(tree.b, axis, by) };
}

function withEdgeAt(tree: Tree, region: Grid, axis: Axis, first: boolean): Tree {
  if (tree.kind === 'panel') return { ...tree, panel: { ...tree.panel, grid: region } };
  if (tree.axis !== axis) {
    const [one, two] = cutAt(region, tree.axis, tree.at);
    return { ...tree, region, a: withEdgeAt(tree.a, one, axis, first), b: withEdgeAt(tree.b, two, axis, first) };
  }
  const by = first ? startOf(region, axis) - startOf(tree.region, axis) : endOf(region, axis) - endOf(tree.region, axis);
  const gives = nearGives(tree, first);
  const at = gives ? tree.at : tree.at + by;
  const [one, two] = cutAt(region, axis, at);
  const near = gives ? withEdgeAt(nearOf(tree, first), first ? one : two, axis, first) : shifted(nearOf(tree, first), axis, by);
  const far = gives ? farOf(tree, first) : withEdgeAt(farOf(tree, first), first ? two : one, axis, first);
  return { ...tree, region, at, ...(first ? { a: near, b: far } : { a: far, b: near }) };
}

export function withoutPanelIn(tree: Tree, id: string): Tree | null {
  if (tree.kind === 'panel') return tree.panel.id === id ? null : tree;
  const a = withoutPanelIn(tree.a, id);
  const b = withoutPanelIn(tree.b, id);
  if (!a || !b) return a || b ? withEdgeAt((a ?? b)!, tree.region, tree.axis, !a) : null;
  return { ...tree, a, b };
}

const replaced = (tree: Tree, part: Tree, next: Tree): Tree => {
  if (tree === part) return next;
  return tree.kind === 'panel' ? tree : { ...tree, a: replaced(tree.a, part, next), b: replaced(tree.b, part, next) };
};

export function withPanelIn(tree: Tree, panel: DeskPanel, spot: Spot, rules: Rules): Tree | null {
  const holds = (part: Tree) => {
    const ids = panelsIn(part).map((p) => p.id);
    return spot.beside.every((id) => ids.includes(id));
  };
  const host = partsOf(tree).filter(holds).at(-1);
  if (!host) return null;
  const axis = axisOf(spot.side);
  const region = regionOf(host);
  const first = isFirst(spot.side);
  const share = spot.atMost === 'all' ? 1 : 0.5;
  const most = toStep(sizeOf(region, axis) * share, rules.step);
  const size = Math.max(leastOf({ kind: 'panel', panel }, axis, rules), Math.min(most, toStep(sizeOf(panel.grid, axis), rules.step)));
  const at = first ? startOf(region, axis) + size : endOf(region, axis) - size;
  const [one, two] = cutAt(region, axis, at);
  const rest = first ? two : one;
  const edgeMoves = giving(host, axis, first).every((p) => size <= sizeOf(p.grid, axis) * share);
  const kept = edgeMoves ? withEdgeAt(host, rest, axis, first) : scaled(host, rest, axis);
  const placed: Tree = { kind: 'panel', panel: { ...panel, grid: first ? one : two } };
  const split: Split = { kind: 'split', axis, region, at, path: '', ...(first ? { a: placed, b: kept } : { a: kept, b: placed }) };
  return replaced(tree, host, split);
}

export function withSwapped(tree: Tree, one: DeskPanel, two: DeskPanel): Tree {
  if (tree.kind === 'split') return { ...tree, a: withSwapped(tree.a, one, two), b: withSwapped(tree.b, one, two) };
  const next = tree.panel.id === one.id ? two : tree.panel.id === two.id ? one : null;
  return next ? { kind: 'panel', panel: { ...next, grid: tree.panel.grid } } : tree;
}
