import type { DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { sharesOf, treeOf } from '../layouts';
import { axisOf, groupsOf, type Axis, type Grid, type Side, type Tree } from '../layouts-tree';

export type Box = { x: number; y: number; w: number; h: number };
export type Target = { swap: string } | { beside: string[]; side: Side };
type Group = { ids: string[]; region: Grid };
export type DropMap = { boxes: ReadonlyMap<string, Box>; groups: Group[]; moved: string | null; rtl: boolean };

const SIDES = ['start', 'end', 'top', 'bottom'] as const satisfies readonly Side[];
const EDGE_BAND = 16;
const BESIDE_SHARE = 0.25;
const REACH = 24;

export function dropMap(desk: DeskWorkspaceV2, boxes: ReadonlyMap<string, Box>, moved: string | null, rtl: boolean): DropMap {
  const tree = treeOf(desk);
  return { boxes, groups: tree ? groupsOf(tree) : [], moved, rtl };
}

const farOf = (region: Grid, side: Side) =>
  side === 'start' ? region.x : side === 'end' ? region.x + region.w : side === 'top' ? region.y : region.y + region.h;
const across = (region: Grid, axis: Axis) => (axis === 'cols' ? region.h : region.w);

function widerGroups(map: DropMap, id: string, side: Side): string[][] {
  const own = map.groups.find((group) => group.ids.length === 1 && group.ids[0] === id);
  if (!own) return [];
  const axis = axisOf(side);
  const wider: { ids: string[]; reach: number }[] = [];
  for (const { ids, region } of [...map.groups].sort((a, b) => a.ids.length - b.ids.length)) {
    const others = ids.filter((one) => one !== map.moved);
    const reach = across(region, axis);
    if (!ids.includes(id) || others.length === 0 || farOf(region, side) !== farOf(own.region, side)) continue;
    if (reach > (wider.at(-1)?.reach ?? across(own.region, axis))) wider.push({ ids: others, reach });
  }
  return wider.map(({ ids }) => ids);
}

function gapTo(box: Box, x: number, y: number) {
  return Math.max(box.x - x, x - box.x - box.w, box.y - y, y - box.y - box.h, 0);
}

export function targetAt(map: DropMap, x: number, y: number): Target | null {
  const near = [...map.boxes].map(([id, box]) => ({ id, box, gap: gapTo(box, x, y) })).sort((a, b) => a.gap - b.gap)[0];
  if (!near || near.gap > REACH) return null;
  const { id, box } = near;
  if (!map.groups.some((group) => group.ids.length === 1 && group.ids[0] === id))
    return map.moved && id !== map.moved ? { swap: id } : null;
  const left = Math.max(0, x - box.x);
  const right = Math.max(0, box.x + box.w - x);
  const px = {
    start: map.rtl ? right : left,
    end: map.rtl ? left : right,
    top: Math.max(0, y - box.y),
    bottom: Math.max(0, box.y + box.h - y),
  };
  const length = (side: Side) => (axisOf(side) === 'cols' ? box.w : box.h);
  const edges = SIDES.flatMap((side) => {
    const groups = widerGroups(map, id, side);
    const band = Math.min(EDGE_BAND, (length(side) * BESIDE_SHARE) / (groups.length + 1));
    return px[side] < band * groups.length ? [{ side, px: px[side], ids: groups[groups.length - 1 - Math.floor(px[side] / band)]! }] : [];
  }).sort((a, b) => a.px - b.px);
  if (edges[0]) return { beside: edges[0].ids, side: edges[0].side };
  if (id === map.moved) return null;
  const shares = SIDES.map((side) => ({ side, share: px[side] / length(side) })).sort((a, b) => a.share - b.share);
  const { side, share } = shares[0]!;
  return map.moved !== null && share >= BESIDE_SHARE ? { swap: id } : { beside: [id], side };
}

export function everyTarget({ groups, moved }: DropMap): Target[] {
  const seen = new Set<string>();
  return groups.flatMap(({ ids }) => {
    const others = ids.filter((id) => id !== moved);
    const key = others.join(' ');
    if (others.length === 0 || seen.has(key)) return [];
    seen.add(key);
    const beside = SIDES.map((side): Target => ({ beside: others, side }));
    return moved !== null && others.length === 1 ? [{ swap: others[0]! }, ...beside] : beside;
  });
}

export const boxOfGrid = (grid: Grid, desk: Box, gap: number, rtl: boolean): Box => {
  const cell = { w: (desk.w + gap) / 24, h: (desk.h + gap) / 24 };
  const w = grid.w * cell.w - gap;
  const x = grid.x * cell.w;
  return { x: desk.x + (rtl ? desk.w - x - w : x), y: desk.y + grid.y * cell.h, w, h: grid.h * cell.h - gap };
};

const SPLIT_LINE = 1;
export function boxInSplits(tree: Tree, id: string, desk: Box, rtl: boolean): Box | null {
  if (tree.kind === 'panel') return tree.panel.id === id ? desk : null;
  const [a, b] = sharesOf(tree);
  const cols = tree.axis === 'cols';
  const room = (cols ? desk.w : desk.h) - SPLIT_LINE;
  const [one, two] = [(room * a) / (a + b), (room * b) / (a + b)];
  const after = one + SPLIT_LINE;
  const first = cols ? { ...desk, x: rtl ? desk.x + two + SPLIT_LINE : desk.x, w: one } : { ...desk, h: one };
  const second = cols ? { ...desk, x: rtl ? desk.x : desk.x + after, w: two } : { ...desk, y: desk.y + after, h: two };
  return boxInSplits(tree.a, id, first, rtl) ?? boxInSplits(tree.b, id, second, rtl);
}

const middle = (box: Box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 });
const HOP_LEAST = 6;

export function hop<T extends { box: Box }>(places: readonly T[], from: Box, key: string): T | null {
  const [cols, on] = { ArrowLeft: [true, -1], ArrowRight: [true, 1], ArrowUp: [false, -1], ArrowDown: [false, 1] }[key] as [
    boolean,
    1 | -1,
  ];
  const here = middle(from);
  const ranked = places
    .map((place) => {
      const at = middle(place.box);
      const [ahead, aside] = cols ? [at.x - here.x, at.y - here.y] : [at.y - here.y, at.x - here.x];
      return { place, ahead: ahead * on, cost: ahead * on + 2 * Math.abs(aside) };
    })
    .filter((one) => one.ahead > HOP_LEAST)
    .sort((a, b) => a.cost - b.cost);
  return ranked[0]?.place ?? null;
}
