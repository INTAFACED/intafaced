/**
 * Where boxes stand. Plain arithmetic without React: a tree of rows and columns whose ends are groups of tabs. Every function
 * takes a tree and gives back a new one; nothing here is ever changed in place, so undo is only the tree from before.
 *
 * Sizes are pixels as they stood when a hand last touched them. When the window changes, the parts that matter most in a row or a
 * column (its charts, else its lists) take what is won or lost, and the others keep their size.
 */
export type Id = string;
export interface Group {
  g: string;
  tabs: readonly Id[];
  on: Id;
}
export interface Split {
  dir: 'row' | 'col';
  parts: readonly Node[];
  sizes: readonly number[];
}
export type Node = Group | Split;
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Side = 'left' | 'right' | 'above' | 'below';
/** A place to put something: onto a group, beside it, between two parts of a row or column, or along a side of the whole desk. */
export type Spot = { onto: string } | { by: string; side: Side } | { path: string; at: number } | { desk: Side };

/** What the arithmetic has to know about a kind of box. */
export interface Meta {
  least: { w: number; h: number };
  likes: { w: number; h: number };
  /** It takes what is left over: 3 a chart, 1 a list, 0 keeps its size. */
  fill: number;
  /** It is never higher than this (the bar over a market). Such a box shares no tabs and stands on top of something. */
  tall?: number;
  /** Below this it still works but looks squeezed. Used only when a layout is made for a width it wasn't made for. */
  good?: { w: number; h: number };
}
export type Know = (id: Id) => Meta;
/** The seam between boxes belongs to the finish. */
let GAP = 4;
export const setGap = (px: number): void => {
  GAP = px;
};

export const isGroup = (n: Node): n is Group => 'tabs' in n;
export const groups = (n: Node): Group[] => (isGroup(n) ? [n] : n.parts.flatMap(groups));
export const ids = (n: Node): Id[] => groups(n).flatMap((g) => g.tabs);
export const groupOf = (n: Node, id: Id): Group | undefined => groups(n).find((g) => g.tabs.includes(id));
export const at = (n: Node, path: string): Node | undefined =>
  path === '' ? n : path.split('.').reduce<Node | undefined>((x, i) => (x && !isGroup(x) ? x.parts[Number(i)] : undefined), n);
const join = (path: string, i: number): string => (path === '' ? String(i) : `${path}.${i}`);

// ---------------------------------------------------------------- how small, how large

const isBar = (n: Node, know: Know): boolean => isGroup(n) && n.tabs.length === 1 && know(n.tabs[0]!).tall !== undefined;
type Axis = 'w' | 'h';
export function least(n: Node, axis: Axis, know: Know, comfort = false): number {
  if (isGroup(n))
    return Math.max(
      ...n.tabs.map((id) => {
        const m = know(id);
        return (comfort && m.good ? m.good : m.least)[axis];
      }),
    );
  const all = n.parts.map((p) => least(p, axis, know, comfort));
  return (n.dir === 'row') === (axis === 'w') ? all.reduce((a, b) => a + b, GAP * (all.length - 1)) : Math.max(...all);
}
function most(n: Node, axis: Axis, know: Know): number {
  if (isGroup(n)) return axis === 'h' && isBar(n, know) ? know(n.tabs[0]!).tall! : Infinity;
  const all = n.parts.map((p) => most(p, axis, know));
  return (n.dir === 'row') === (axis === 'w')
    ? all.reduce((a, b) => a + b, GAP * (all.length - 1))
    : Math.max(least(n, axis, know), Math.min(...all));
}
const fillOf = (n: Node, know: Know): number => Math.max(...ids(n).map((id) => know(id).fill));
export const fits = (n: Node, w: number, h: number, know: Know, comfort = false): boolean =>
  least(n, 'w', know, comfort) <= w && least(n, 'h', know, comfort) <= h;

/** Whole pixels that add up to exactly `room`. */
function whole(sizes: number[], room: number): number[] {
  sizes = sizes.map((s) => (Math.abs(s - Math.round(s)) < 1e-6 ? Math.round(s) : s));
  const out = sizes.map(Math.floor);
  let left = room - out.reduce((a, b) => a + b, 0);
  const order = sizes.map((s, i) => [s - Math.floor(s), i] as const).sort((a, b) => b[0] - a[0]);
  for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left--) out[order[k]![1]]!++;
  return out;
}
/** Shares `room` in proportion to `sizes`, nobody under its least or over its most. */
function share(room: number, sizes: number[], low: number[], high: number[]): number[] {
  const out = sizes.map(() => 0),
    open = new Set(sizes.keys());
  let left = room;
  for (;;) {
    const sum = [...open].reduce((a, i) => a + Math.max(sizes[i]!, 1), 0);
    const bad = [...open].map((i) => {
      const v = (left * Math.max(sizes[i]!, 1)) / sum;
      return { i, over: v < low[i]! ? low[i]! - v : v > high[i]! ? high[i]! - v : 0 };
    });
    const total = bad.reduce((a, b) => a + b.over, 0);
    const stuck = bad.filter((b) => (total >= 0 ? b.over > 0 : b.over < 0));
    if (!stuck.length) {
      for (const i of open) out[i] = (left * Math.max(sizes[i]!, 1)) / sum;
      return out;
    }
    for (const { i } of stuck) {
      out[i] = total >= 0 ? low[i]! : high[i]!;
      left -= out[i]!;
      open.delete(i);
    }
    if (!open.size) return out;
  }
}
export function shares(room: number, parts: readonly { size: number; low: number; high: number; fill: number }[]): number[] {
  const low = parts.map((p) => p.low),
    sum = (a: number[]): number => a.reduce((x, y) => x + y, 0),
    least = sum(low);
  // Smaller than everything's least: nothing can be right any more, but nothing overlaps either.
  if (room <= least)
    return whole(
      low.map((l) => (Math.max(0, room) * l) / (least || 1)),
      Math.max(0, room),
    );
  const best = Math.max(...parts.map((p) => (p.high === Infinity ? p.fill : -1)));
  const grows = parts.map((p) => p.fill === best && p.high === Infinity);
  const out = parts.map((p, i) => (grows[i] ? 0 : Math.min(p.high, Math.max(p.low, p.size))));
  const need = sum(parts.map((p, i) => (grows[i] ? p.low : 0)));
  let left = room - sum(out);
  if (left < need) {
    const slack = sum(out) - sum(parts.map((p, i) => (grows[i] ? 0 : p.low))),
      give = need - left;
    parts.forEach((p, i) => {
      if (!grows[i]) out[i] = out[i]! - (give * (out[i]! - p.low)) / (slack || 1);
    });
    left = need;
  }
  const who = parts.flatMap((_, i) => (grows[i] ? [i] : []));
  if (!who.length) {
    out[out.length - 1]! += left;
    return whole(out, room);
  }
  const got = share(
    left,
    who.map((i) => parts[i]!.size),
    who.map((i) => parts[i]!.low),
    who.map(() => Infinity),
  );
  who.forEach((i, k) => {
    out[i] = got[k]!;
  });
  return whole(out, room);
}

// ---------------------------------------------------------------- where everything stands

export interface Edge {
  path: string;
  i: number;
  dir: 'row' | 'col';
  rect: Rect;
  /** How far it can be pulled back and on. */ back: number;
  on: number;
  now: number;
}
export interface Stand {
  groups: Map<string, Rect>;
  edges: Edge[];
  splits: Map<string, Rect>;
}
function sizesIn(n: Split, r: Rect, know: Know): number[] {
  const axis: Axis = n.dir === 'row' ? 'w' : 'h';
  return shares(
    r[axis] - GAP * (n.parts.length - 1),
    n.parts.map((p, i) => ({ size: n.sizes[i] ?? 1, low: least(p, axis, know), high: most(p, axis, know), fill: fillOf(p, know) })),
  );
}
export function stand(tree: Node, r: Rect, know: Know): Stand {
  const out: Stand = { groups: new Map(), edges: [], splits: new Map() };
  const go = (n: Node, r: Rect, path: string): void => {
    if (isGroup(n)) {
      out.groups.set(n.g, r);
      return;
    }
    out.splits.set(path, r);
    const row = n.dir === 'row',
      axis: Axis = row ? 'w' : 'h',
      sizes = sizesIn(n, r, know);
    let from = row ? r.x : r.y;
    n.parts.forEach((p, i) => {
      const s = sizes[i]!;
      go(p, row ? { x: from, y: r.y, w: s, h: r.h } : { x: r.x, y: from, w: r.w, h: s }, join(path, i));
      from += s;
      const q = n.parts[i + 1];
      if (q) {
        const t = sizes[i + 1]!,
          a = s - least(p, axis, know),
          b = t - least(q, axis, know);
        const back = Math.max(0, Math.min(a, most(q, axis, know) - t)),
          on = Math.max(0, Math.min(b, most(p, axis, know) - s));
        out.edges.push({
          path,
          i,
          dir: n.dir,
          rect: row ? { x: from, y: r.y, w: GAP, h: r.h } : { x: r.x, y: from, w: r.w, h: GAP },
          back,
          on,
          now: s,
        });
      }
      from += GAP;
    });
  };
  go(tree, r, '');
  return out;
}
/** The same tree with the sizes it really stands at. Every change begins here, so that what moves is only what was meant. */
export function settle(n: Node, w: number, h: number, know: Know): Node {
  const go = (n: Node, r: Rect): Node => {
    if (isGroup(n)) return n;
    const row = n.dir === 'row',
      sizes = sizesIn(n, r, know);
    return { ...n, sizes, parts: n.parts.map((p, i) => go(p, row ? { ...r, w: sizes[i]! } : { ...r, h: sizes[i]! })) };
  };
  return go(n, { x: 0, y: 0, w, h });
}

// ---------------------------------------------------------------- changing it

/** One part alone is no row, a row in a row is one row, and a bar stands over things, never beside them. */
export function tidy(n: Node, know: Know): Node {
  if (isGroup(n)) return n;
  const parts: Node[] = [],
    sizes: number[] = [];
  n.parts.forEach((raw, i) => {
    const p = tidy(raw, know),
      s = n.sizes[i] ?? 1;
    if (!isGroup(p) && p.dir === n.dir) {
      const sum = p.sizes.reduce((a, b) => a + b, 0) || 1,
        room = Math.max(1, s - GAP * (p.parts.length - 1));
      p.parts.forEach((q, k) => {
        parts.push(q);
        sizes.push((p.sizes[k]! * room) / sum);
      });
    } else {
      parts.push(p);
      sizes.push(s);
    }
  });
  if (parts.length === 1) return parts[0]!;
  if (n.dir === 'row') {
    const bar = parts.findIndex((p) => isBar(p, know));
    if (bar >= 0) {
      const under: Split = { dir: 'row', parts: parts.filter((_, i) => i !== bar), sizes: sizes.filter((_, i) => i !== bar) };
      return tidy({ dir: 'col', parts: [parts[bar]!, under], sizes: [know((parts[bar] as Group).tabs[0]!).tall!, 1000] }, know);
    }
  }
  return { dir: n.dir, parts, sizes };
}
const swapIn = (n: Node, g: string, by: (x: Group) => Node | null): Node | null => {
  if (isGroup(n)) return n.g === g ? by(n) : n;
  const next = n.parts.map((p) => swapIn(p, g, by));
  if (next.every((p, i) => p === n.parts[i])) return n;
  const kept = next.flatMap((p, i) => (p ? [[p, n.sizes[i]!] as const] : []));
  return kept.length ? { ...n, parts: kept.map((k) => k[0]), sizes: kept.map((k) => k[1]) } : null;
};
export function show(n: Node, id: Id): Node {
  const g = groupOf(n, id);
  return !g || g.on === id ? n : swapIn(n, g.g, (x) => ({ ...x, on: id }))!;
}
/** Takes boxes out. Null when nothing is left. */
export function without(n: Node, gone: readonly Id[], know: Know): Node | null {
  let out: Node | null = n;
  for (const g of groups(n)) {
    if (!out || !g.tabs.some((t) => gone.includes(t))) continue;
    out = swapIn(out, g.g, (x) => {
      const tabs = x.tabs.filter((t) => !gone.includes(t));
      return tabs.length
        ? { ...x, tabs, on: tabs.includes(x.on) ? x.on : (tabs[Math.max(0, x.tabs.indexOf(x.on) - 1)] ?? tabs[0]!) }
        : null;
    });
  }
  return out && tidy(out, know);
}
const across = (side: Side): 'row' | 'col' => (side === 'left' || side === 'right' ? 'row' : 'col');
const before = (side: Side): boolean => side === 'left' || side === 'above';

/** Puts a group into a place. `want` is the size it would like; it takes no more than half of what is there. The tree must be settled. */
export function put(n: Node, what: Group, spot: Spot, want: { w: number; h: number }, r: Rect, know: Know): Node | null {
  const bar = isBar(what, know),
    now = stand(n, r, know);
  const sizeFor = (dir: 'row' | 'col', have: number): number => {
    const axis: Axis = dir === 'row' ? 'w' : 'h',
      low = least(what, axis, know);
    return Math.min(most(what, axis, know), Math.max(low, Math.min(Math.round(want[axis]), Math.floor((have - GAP) / 2))));
  };
  const cut = (dir: 'row' | 'col', a: Node, first: boolean, have: number): Split => {
    const s = sizeFor(dir, have),
      left = Math.max(1, have - s - GAP);
    return { dir, parts: first ? [what, a] : [a, what], sizes: first ? [s, left] : [left, s] };
  };
  if ('onto' in spot) {
    const to = groups(n).find((g) => g.g === spot.onto);
    if (!to || bar || isBar(to, know)) return null;
    return swapIn(n, to.g, (x) => ({ ...x, tabs: [...x.tabs, ...what.tabs.filter((t) => !x.tabs.includes(t))], on: what.on }));
  }
  if ('by' in spot) {
    const rect = now.groups.get(spot.by),
      to = groups(n).find((g) => g.g === spot.by);
    if (!rect || !to) return null;
    if ((bar || isBar(to, know)) && across(spot.side) === 'row') return null;
    const dir = across(spot.side);
    return tidy(
      swapIn(n, spot.by, (x) => cut(dir, x, before(spot.side), dir === 'row' ? rect.w : rect.h))!,
      know,
    );
  }
  if ('desk' in spot) {
    const dir = across(spot.desk);
    if (bar && dir === 'row') return null;
    return tidy(cut(dir, n, before(spot.desk), dir === 'row' ? r.w : r.h), know);
  }
  const line = at(n, spot.path),
    room = now.splits.get(spot.path);
  if (!line || isGroup(line) || !room || (bar && line.dir === 'row')) return null;
  const s = sizeFor(line.dir, line.dir === 'row' ? room.w : room.h);
  // The two beside the gap give the room; a chart further away would only move for no reason.
  const parts = [...line.parts],
    sizes = [...line.sizes];
  parts.splice(spot.at, 0, what);
  sizes.splice(spot.at, 0, s);
  const next: Split = { ...line, parts, sizes };
  const go = (x: Node, path: string): Node =>
    path === spot.path
      ? next
      : isGroup(x)
        ? x
        : {
            ...x,
            parts: x.parts.map((p, i) =>
              spot.path === join(path, i) || spot.path.startsWith(`${join(path, i)}.`) ? go(p, join(path, i)) : p,
            ),
          };
  return tidy(go(n, ''), know);
}
/** Moves boxes that already stand somewhere. Null when it can't be, or when something would become too small. */
export function move(tree: Node, what: readonly Id[], spot: Spot, r: Rect, know: Know): Node | null {
  const from = groupOf(tree, what[0]!),
    now = settle(tree, r.w, r.h, know);
  if (!from) return null;
  const whole = from.tabs.every((t) => what.includes(t));
  const target = 'onto' in spot ? spot.onto : 'by' in spot ? spot.by : null;
  if (whole && target === from.g) return null;
  const rect = stand(now, r, know).groups.get(from.g)!;
  // A path counts in the tree as it is seen. Taking something out first would move it, so a stand-in keeps the place warm.
  const g: Group = {
    g: whole
      ? from.g
      : freeId(
          groups(tree).map((x) => x.g),
          'g',
        ),
    tabs: what,
    on: what.includes(from.on) ? from.on : what[0]!,
  };
  const ghost = '\0',
    left = swapIn(now, from.g, (x) =>
      whole
        ? { g: ghost, tabs: x.tabs, on: x.on }
        : { ...x, tabs: x.tabs.filter((t) => !what.includes(t)), on: what.includes(x.on) ? x.tabs.find((t) => !what.includes(t))! : x.on },
    )!;
  const put1 = put(left, g, spot, { w: rect.w, h: rect.h }, r, know);
  const out = put1 && (whole ? swapIn(put1, ghost, () => null) : put1);
  if (!out) return null;
  const clean = tidy(out, know);
  return fits(clean, r.w, r.h, know) ? settle(clean, r.w, r.h, know) : null;
}
/** A new box. */
export function add(tree: Node | null, id: Id, spot: Spot, r: Rect, know: Know): Node | null {
  const g: Group = { g: freeId(tree ? groups(tree).map((x) => x.g) : [], 'g'), tabs: [id], on: id };
  if (!tree) return g;
  const out = put(settle(tree, r.w, r.h, know), g, spot, know(id).likes, r, know);
  return out && fits(out, r.w, r.h, know) ? settle(out, r.w, r.h, know) : null;
}
/**
 * A box that was away while the desk around it changed, back between its old neighbours and as large as it was. `was`: the desk it left, `now`: the one
 * without it. Null when none of them is left or it doesn't fit there any more.
 */
export function again(was: Node, now: Node, id: Id, r: Rect, know: Know): Node | null {
  const home = groupOf(was, id),
    tree = settle(now, r.w, r.h, know),
    left = new Set(ids(tree));
  if (!home || left.has(id) || isBar(home, know)) return null;
  const check = (n: Node): Node | null => {
    const out = tidy(n, know);
    return fits(out, r.w, r.h, know) ? settle(out, r.w, r.h, know) : null;
  };
  const mates = home.tabs.filter((t) => left.has(t));
  if (mates.length) {
    const g = groupOf(tree, mates[0]!)!,
      // Its own number among the tabs, whatever was added behind them.
      at0 = g.tabs.filter((t) => home.tabs.indexOf(t) >= 0 && home.tabs.indexOf(t) < home.tabs.indexOf(id)).length,
      // It stood in front, and nobody has opened another tab there since.
      front = home.on === id && g.on === home.tabs.filter((t) => t !== id)[Math.max(0, home.tabs.indexOf(id) - 1)];
    return check(swapIn(tree, g.g, (x) => ({ ...x, tabs: [...x.tabs.slice(0, at0), id, ...x.tabs.slice(at0)], on: front ? id : x.on }))!);
  }
  const line = (n: Node): { of: Split; i: number } | null => {
    if (isGroup(n)) return null;
    const i = n.parts.indexOf(home);
    return i >= 0 ? { of: n, i } : n.parts.reduce<{ of: Split; i: number } | null>((found, p) => found ?? line(p), null);
  };
  const stood = line(was);
  if (!stood) return null;
  const { of, i } = stood,
    beside = of.parts
      .map((p, k) => ({ k, all: ids(p).filter((x) => left.has(x) && know(x).tall === undefined) }))
      .filter(({ k, all }) => k !== i && all.length)
      .sort((a, b) => Math.abs(a.k - i) - Math.abs(b.k - i) || a.k - b.k)[0];
  if (!beside) return null;
  const first = beside.k > i,
    size = of.sizes[i]!,
    row = of.dir === 'row',
    { groups: rects, splits } = stand(tree, r, know),
    holds = (n: Node): boolean => {
      const all = ids(n);
      return beside.all.every((x) => all.includes(x));
    };
  const go = (n: Node, path: string): Node => {
    const k = isGroup(n) ? -1 : n.parts.findIndex(holds);
    if (!isGroup(n) && k >= 0) {
      const part = n.parts[k]!,
        deeper = !isGroup(part) && part.parts.some(holds);
      if (n.dir !== of.dir || deeper) return { ...n, parts: n.parts.map((p, q) => (q === k ? go(p, join(path, k)) : p)) };
      const to = first ? k : k + 1,
        sizes = n.sizes.map((s, q) => (q === k ? Math.max(1, s - size - GAP) : s));
      return {
        ...n,
        parts: [...n.parts.slice(0, to), home1, ...n.parts.slice(to)],
        sizes: [...sizes.slice(0, to), size, ...sizes.slice(to)],
      };
    }
    const rect = isGroup(n) ? rects.get(n.g) : splits.get(path),
      rest = Math.max(1, (rect ? (row ? rect.w : rect.h) : size * 2) - size - GAP);
    return { dir: of.dir, parts: first ? [home1, n] : [n, home1], sizes: first ? [size, rest] : [rest, size] };
  };
  const taken = groups(tree).some((g) => g.g === home.g),
    home1: Group = {
      g: taken
        ? freeId(
            groups(tree).map((g) => g.g),
            'g',
          )
        : home.g,
      tabs: [id],
      on: id,
    };
  return check(go(tree, ''));
}
/** Two groups change places. */
export function swap(tree: Node, a: string, b: string, r: Rect, know: Know): Node | null {
  const x = groups(tree).find((g) => g.g === a),
    y = groups(tree).find((g) => g.g === b);
  if (!x || !y || a === b || isBar(x, know) || isBar(y, know)) return null;
  const go = (n: Node): Node => (isGroup(n) ? (n.g === a ? y : n.g === b ? x : n) : { ...n, parts: n.parts.map(go) });
  const out = go(settle(tree, r.w, r.h, know));
  return fits(out, r.w, r.h, know) ? settle(out, r.w, r.h, know) : null;
}
/** Pulls the edge after part `i`. It stops where one of the two would become too small. The tree must be settled. */
export function pull(tree: Node, path: string, i: number, by: number, r: Rect, know: Know): Node {
  const edge = stand(tree, r, know).edges.find((e) => e.path === path && e.i === i);
  if (!edge) return tree;
  const d = Math.round(Math.max(-edge.back, Math.min(edge.on, by)));
  if (!d) return tree;
  const go = (n: Node, here: string): Node => {
    if (isGroup(n)) return n;
    if (here === path) return { ...n, sizes: n.sizes.map((s, k) => (k === i ? s + d : k === i + 1 ? s - d : s)) };
    return {
      ...n,
      parts: n.parts.map((p, k) => (path === join(here, k) || path.startsWith(`${join(here, k)}.`) ? go(p, join(here, k)) : p)),
    };
  };
  return settle(go(tree, ''), r.w, r.h, know);
}
/** The two at an edge become equally large. */
export function even(tree: Node, path: string, i: number, r: Rect, know: Know): Node {
  const now = settle(tree, r.w, r.h, know),
    n = at(now, path);
  return !n || isGroup(n) ? tree : pull(now, path, i, (n.sizes[i + 1]! - n.sizes[i]!) / 2, r, know);
}
export function next(rects: ReadonlyMap<string, Rect>, from: string, side: Side): string | null {
  const a = rects.get(from);
  if (!a) return null;
  let best: string | null = null,
    score = Infinity;
  for (const [g, b] of rects) {
    if (g === from) continue;
    const away =
      side === 'left' ? a.x - (b.x + b.w) : side === 'right' ? b.x - (a.x + a.w) : side === 'above' ? a.y - (b.y + b.h) : b.y - (a.y + a.h);
    if (away < 0) continue;
    const row = across(side) === 'row',
      over = row ? Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) : Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    if (over <= 0) continue;
    const s = away * 1000 - over;
    if (s < score) {
      score = s;
      best = g;
    }
  }
  return best;
}
export function freeId(taken: readonly string[], base: string): string {
  const has = new Set(taken);
  for (let n = 1; ; n++) if (!has.has(base + n)) return base + n;
}

// ---------------------------------------------------------------- a width it wasn't made for

/** Who stays in sight longest, and with whom a kind likes to share tabs. */
const RANK: Record<string, number> = {
  ticket: 10,
  chart: 9,
  strip: 8,
  positions: 7,
  book: 6,
  orders: 5,
  watchlist: 4,
  trades: 3,
  account: 2,
  history: 2,
  funding: 1,
};
const LIKES: Record<string, readonly string[]> = {
  trades: ['book', 'positions', 'orders'],
  book: ['trades', 'positions', 'orders'],
  account: ['watchlist', 'positions', 'orders'],
  watchlist: ['account', 'positions', 'orders'],
  orders: ['positions', 'history'],
  history: ['orders', 'positions'],
  funding: ['history', 'positions', 'orders'],
  positions: ['orders', 'history'],
  chart: ['chart'],
  ticket: ['positions', 'orders'],
};
/** Lets boxes share tabs until all of them stand well in this space. Nothing is lost, nothing is squeezed. */
export function fold(tree: Node, w: number, h: number, know: Know, kind: (id: Id) => string): Node {
  let n = tree;
  const rank = (x: Node): number => Math.max(...ids(x).map((id) => RANK[kind(id)] ?? 0));
  for (let guard = 0; guard < 200 && !fits(n, w, h, know, true); guard++) {
    const tight: { part: Node; rank: number }[] = [];
    const now = stand(n, { x: 0, y: 0, w, h }, know);
    const look = (x: Node, path: string): void => {
      if (isGroup(x)) return;
      const r = now.splits.get(path)!,
        axis: Axis = x.dir === 'row' ? 'w' : 'h',
        far = path === '' ? { w, h }[axis] : r[axis];
      if (least(x, axis, know, true) > far)
        for (const p of x.parts)
          if (!isBar(p, know) && groups(x).some((g) => !groups(p).includes(g) && !isBar(g, know)))
            tight.push({ part: p, rank: rank(p) + groups(p).length / 100 });
      x.parts.forEach((p, i) => look(p, join(path, i)));
    };
    look(n, '');
    // The least important goes first; of two alike the later one.
    let pick = tight[0];
    for (const t of tight) if (t.rank <= pick!.rank) pick = t;
    if (!pick) {
      const all = groups(n)
        .filter((g) => !isBar(g, know))
        .sort((a, b) => rank(a) - rank(b));
      if (all.length < 2) return n;
      pick = { part: all[0]!, rank: 0 };
    }
    const gone = ids(pick.part),
      lead = [...gone].sort((a, b) => (RANK[kind(b)] ?? 0) - (RANK[kind(a)] ?? 0))[0]!;
    const rest = without(n, gone, know)!,
      others = groups(rest).filter((g) => !isBar(g, know));
    if (!others.length) return n;
    const wish = LIKES[kind(lead)] ?? [];
    const to =
      wish.map((k) => others.find((g) => g.tabs.some((t) => kind(t) === k))).find(Boolean) ??
      [...others].sort((a, b) => rank(a) - rank(b))[0]!;
    n = swapIn(rest, to.g, (x) => ({ ...x, tabs: [...x.tabs, ...gone] }))!;
  }
  return fits(n, w, h, know, true) ? n : squeeze(n, w, h, know, kind);
}
/** The last word when even one group can't look good: only the real least counts, then everything becomes one group under its bar. */
function squeeze(n: Node, w: number, h: number, know: Know, kind: (id: Id) => string): Node {
  if (fits(n, w, h, know)) return n;
  const all = ids(n).filter((id) => know(id).tall === undefined);
  if (!all.length) return n;
  const one: Group = {
    g: groups(n).find((g) => g.tabs.includes(all[0]!))!.g,
    tabs: all,
    on: all.find((id) => kind(id) === 'chart') ?? all[0]!,
  };
  const bars = groups(n).filter((g) => isBar(g, know));
  return bars.length ? { dir: 'col', parts: [...bars, one], sizes: [...bars.map((b) => know(b.tabs[0]!).tall!), 1000] } : one;
}

/** `n` charts in even rows. `cols` is how many stand beside each other; when they don't fill every row, the first ones stand wider. */
export function grid(all: readonly Id[], cols: number, name: (i: number) => string): Node {
  const rows: Node[] = [];
  for (let i = 0, end = all.length % cols || cols; i < all.length; i = end, end += cols) {
    const line = all.slice(i, end).map((id, k): Group => ({ g: name(i + k), tabs: [id], on: id }));
    rows.push(line.length === 1 ? line[0]! : { dir: 'row', parts: line, sizes: line.map(() => 100) });
  }
  return rows.length === 1 ? rows[0]! : { dir: 'col', parts: rows, sizes: rows.map(() => 100) };
}
/** Puts a tree where a group stands. */
export const plant = (n: Node, g: string, tree: Node, know: Know): Node =>
  tidy(
    swapIn(n, g, () => tree)!,
    know,
  );
