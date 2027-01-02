/** Where a new panel could stand on this desk: the place it takes by itself first, then others that lie well apart. Plain arithmetic, like `layout.ts`. */
import { type Box, type Desk, type Kinds, knows } from './desks.ts';
import { add, freeId, GAP, groupOf, groups, type Id, type Node, type Rect, type Side, type Spot, stand } from './layout.ts';
import { suited } from './store.ts';

export interface Place {
  spot: Spot;
  /** The desk as it would stand, and the panel on it. */
  tree: Node;
  rect: Rect;
  /** Everything that stands there then. */
  rects: readonly Rect[];
  /** Where its number stands: on the seam it would open, or on the edge it would take, because nothing is written there. */
  mark: { x: number; y: number };
  /** The seam beside it, for when something covers that one. */
  beside: number;
}
/** What moves on this desk when the panel takes its place, each with where it stands now. */
export interface Room {
  id: Id;
  was: Rect;
  rect: Rect;
}
const SIDES: readonly Side[] = ['right', 'below', 'left', 'above'];
/** Half a number, so that none is cut off at the end of the desk. */
const HALF = 13;
/** The middle of one side of this. */
function edge(r: Rect, side: Side): { x: number; y: number } {
  const row = side === 'left' || side === 'right';
  return {
    x: row ? (side === 'left' ? r.x - GAP / 2 : r.x + r.w + GAP / 2) : r.x + r.w / 2,
    y: row ? r.y + r.h / 2 : side === 'above' ? r.y - GAP / 2 : r.y + r.h + GAP / 2,
  };
}
/** Along a side of the whole desk: where two panels meet there, nearest to its middle. One panel alone has only its middle. */
function rim(r: Rect, side: Side, all: Iterable<Rect>): { x: number; y: number } {
  const row = side === 'left' || side === 'right',
    at = edge(r, side),
    mid = row ? at.y : at.x;
  const meets = [...all].flatMap((g) => {
    const on = { left: g.x <= r.x, right: g.x + g.w >= r.x + r.w - 1, above: g.y <= r.y, below: g.y + g.h >= r.y + r.h - 1 }[side],
      end = row ? g.y + g.h : g.x + g.w;
    return on && end < (row ? r.h : r.w) - 1 ? [end + GAP / 2] : [];
  });
  const to = meets.sort((a, b) => Math.abs(a - mid) - Math.abs(b - mid))[0] ?? mid;
  return row ? { x: at.x, y: to } : { x: to, y: at.y };
}
const same = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

/** The desk with one more box on it, as `Store.add` makes it. */
function withOne(d: Desk, kind: string, away: readonly Id[]): { id: Id; boxes: Record<Id, Box> } {
  const id = freeId([...Object.keys(d.boxes), ...away], kind);
  return { id, boxes: { ...d.boxes, [id]: { kind, link: kind === 'chart' ? 0 : 1, market: null, chosen: undefined } } };
}
/** `most`: so many, the best one included. None: there is no room. */
export function places(d: Desk, kind: string, r: Rect, kinds: Kinds, away: readonly Id[], most: number): Place[] {
  const { id, boxes } = withOne(d, kind, away),
    know = knows(boxes, kinds),
    best = suited(d, id, kind, r, know);
  if (!best) return [];
  const now = stand(d.tree, r, know),
    spots: Spot[] = [
      ...groups(d.tree).flatMap((g): Spot[] => [...SIDES.map((side) => ({ by: g.g, side })), { onto: g.g }]),
      ...SIDES.map((desk) => ({ desk })),
      ...now.edges.map((e) => ({ path: e.path, at: e.i + 1 })),
    ],
    likes = know(id).likes,
    bar = know(id).tall !== undefined,
    key = JSON.stringify(best);
  const all = spots.flatMap((spot) => {
    const tree = add(d.tree, id, spot, r, know);
    if (!tree) return [];
    const at = stand(tree, r, know).groups,
      rect = at.get(groupOf(tree, id)!.g)!;
    const seam = 'path' in spot && now.edges.find((e) => e.path === spot.path && e.i === spot.at - 1)?.rect,
      on = seam
        ? { x: seam.x + seam.w / 2, y: seam.y + seam.h / 2 }
        : 'desk' in spot
          ? rim(r, spot.desk, now.groups.values())
          : 'by' in spot
            ? edge(now.groups.get(spot.by)!, spot.side)
            : { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 },
      by = 'by' in spot ? now.groups.get(spot.by)! : null,
      beside = by ? (by.x > r.x ? by.x - GAP / 2 : by.x + by.w + GAP / 2) : on.x,
      mark = { x: Math.max(HALF, Math.min(r.w - HALF, on.x)), y: Math.max(HALF, Math.min(r.h - HALF, on.y)) };
    return [{ spot, tree, rect, at, mark, beside: Math.max(HALF, Math.min(r.w - HALF, beside)) }];
  });
  const first = all.find((p) => JSON.stringify(p.tree) === key);
  if (!first) return [];
  // As for the place it takes by itself: never at the price of a chart nobody can read any more.
  const good = all.filter((p) =>
    groups(p.tree).every((g) => !g.tabs.some((t) => t === id || d.boxes[t]?.kind === 'chart') || bar || p.at.get(g.g)!.h >= 130),
  );
  const far = Math.hypot(r.w, r.h),
    mid = (x: Rect): [number, number] => [x.x + x.w / 2, x.y + x.h / 2],
    apart = (a: Rect, b: Rect): number => {
      const [x, y] = mid(a),
        [u, v] = mid(b);
      return Math.hypot(x - u, y - v);
    },
    suits = (p: Pick<Place, 'spot' | 'rect'>): number =>
      Math.min(1, p.rect.w / likes.w) * Math.min(1, p.rect.h / likes.h) * 0.2 - ('onto' in p.spot ? 0.06 : 0);
  const out = [first];
  while (out.length < most) {
    let next: (typeof all)[number] | null = null,
      score = -Infinity;
    for (const p of good) {
      const near = Math.min(...out.map((o) => apart(o.rect, p.rect)));
      // Each has a number of its own, and two never lie on each other.
      if (near < 44 || out.some((o) => Math.hypot(o.mark.x - p.mark.x, o.mark.y - p.mark.y) < 44)) continue;
      const s = Math.min(near / far, 0.35) + suits(p);
      if (s > score) [next, score] = [p, s];
    }
    if (!next) break;
    out.push(next);
  }
  // The others count on from the left, as they are read.
  return [first, ...out.slice(1).sort((a, b) => a.rect.x - b.rect.x || a.rect.y - b.rect.y)].map(({ at, ...p }) => ({
    ...p,
    rects: [...at.values()],
  }));
}
/** Two numbers closer than this lie on each other. */
const CLEAR = 26;
/**
 * Where each number stands, so that all of them can be seen beside `cover`, the window they are chosen in. The one that is shown (`at`) stands in the
 * corner of its place, every other on its mark. One that would be covered stands beside its place, then within it, then as near as there is room.
 */
export function numbersAt(
  all: readonly Pick<Place, 'rect' | 'mark' | 'beside'>[],
  at: number,
  cover: Rect | null,
  desk: { w: number; h: number },
): { x: number; y: number }[] {
  type Point = { x: number; y: number };
  const edge = HALF + 1,
    foot = cover ? cover.y + cover.h : 0;
  const free = (p: Point, others: readonly Point[]): boolean =>
    p.x >= HALF &&
    p.y >= HALF &&
    p.x <= desk.w - HALF &&
    p.y <= desk.h - HALF &&
    !(cover && p.x > cover.x - edge && p.x < cover.x + cover.w + edge && p.y > cover.y - edge && p.y < foot + edge) &&
    !others.some((o) => Math.abs(o.x - p.x) < CLEAR && Math.abs(o.y - p.y) < CLEAR);
  const find = (r: Rect, wants: readonly Point[], others: readonly Point[]): Point => {
    const good = wants.find((p) => free(p, others));
    if (good) return good;
    // The nearest free point always touches an edge of what is in its way.
    const [from] = wants as [Point],
      step = CLEAR + 2,
      xs = [from.x, ...(cover ? [cover.x - edge, cover.x + cover.w + edge] : []), ...others.flatMap((o) => [o.x - step, o.x + step])],
      ys = [from.y, ...(cover ? [cover.y - edge, foot + edge] : []), ...others.flatMap((o) => [o.y - step, o.y + step])],
      far = (p: Point): number =>
        Math.hypot(p.x - from.x, p.y - from.y) + (p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h ? 0 : desk.w + desk.h);
    return (
      xs
        .flatMap((x) => ys.map((y) => ({ x, y })))
        .filter((p) => free(p, others))
        .sort((a, b) => far(a) - far(b))[0] ?? from
    );
  };
  // The others first, so that none of them moves when another place is shown.
  const out: Point[] = [];
  for (const { rect, mark, beside } of all)
    out.push(find(rect, [mark, { x: beside, y: (Math.max(foot, rect.y) + rect.y + rect.h) / 2 }], out));
  const shown = all[at];
  if (shown) {
    const { rect } = shown,
      corner = { x: rect.x + 16, y: rect.y + 16 };
    out[at] = find(
      rect,
      [corner, { x: corner.x, y: foot + 16 }].filter((p) => p.y < rect.y + rect.h),
      out.filter((_, i) => i !== at),
    );
  }
  return out;
}
/** The panels that give room, or all of them (`all`) when one fills the desk and hides the rest. */
export function makesRoom(d: Desk, p: Place, kind: string, r: Rect, kinds: Kinds, away: readonly Id[], all = false): Room[] {
  const know = knows(withOne(d, kind, away).boxes, kinds),
    was = stand(d.tree, r, know).groups,
    then = stand(p.tree, r, know).groups;
  return groups(d.tree).flatMap((g) => {
    const a = was.get(g.g),
      b = then.get(g.g);
    return a && b && !('onto' in p.spot && p.spot.onto === g.g) && (all || !same(a, b)) ? [{ id: g.on, was: a, rect: b }] : [];
  });
}
