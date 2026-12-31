/**
 * Where a panel belongs that stands in a window of its own. What is kept of a desk always holds it there, so nothing is lost when the browser ends
 * without asking. It comes with `between-tabs.ts` once the desk stands.
 */
import { asKept, type Box, type Desk, deskAt, type Desks, itsOwn, knows, passing, save, type Shows, type Width } from './desks.ts';
import {
  fits,
  freeId,
  GAP,
  type Group,
  groupOf,
  groups,
  type Id,
  ids,
  isBar,
  isGroup,
  join,
  type Know,
  type Node,
  type Rect,
  settle,
  show,
  type Split,
  stand,
  swapIn,
  tidy,
  without,
} from './layout.ts';
import { type Out, type Step, type Store, suited } from './store.ts';

/** A desk while panels of it are out, and the same desk with all of them in their places. */
interface Pair {
  bare: Node;
  whole: Node;
}
/** So many arrangements are known by heart while a panel is out. */
const PAIRS = 40;
const known = new WeakMap<Store, Map<string, Pair>>();
/** Which tab is open doesn't make it another arrangement. */
const shape = (setUp: string, width: Width, tree: Node): string =>
  JSON.stringify([setUp, width, tree], (k, v: unknown) => (k === 'on' ? undefined : v));

/** Says how a desk stands with everything in its place, for as long as something of it is out. */
export function pair(s: Store, setUp: string, width: Width, bare: Node, whole: Node): void {
  const all = known.get(s) ?? new Map<string, Pair>(),
    key = shape(setUp, width, bare);
  known.set(s, all);
  all.delete(key);
  all.set(key, { bare, whole });
  if (all.size > PAIRS) all.delete(all.keys().next().value!);
}
const outOf = (s: Store, setUp: string, width: Width): [Id, Out][] =>
  [...s.homes].filter(([, h]) => h.setUp === setUp && h.width === width && h.whose === s.others);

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

/** No room is left anywhere: it waits as a tab behind the largest group. Tight is better than gone. */
function behind(tree: Node, id: Id, r: Rect, know: Know): Node | null {
  const rects = stand(tree, r, know).groups,
    size = (g: Group): number => (rects.get(g.g)?.w ?? 0) * (rects.get(g.g)?.h ?? 0),
    [to] = groups(tree)
      .filter((g) => !isBar(g, know))
      .sort((a, b) => size(b) - size(a));
  return to ? swapIn(tree, to.g, (x) => ({ ...x, tabs: [...x.tabs, id] })) : null;
}
/** This desk with everything in its place that stands in a window of its own. */
export function housed(s: Store, setUp: string, width: Width, d: Desk): Desk {
  const out = outOf(s, setUp, width).filter(([id]) => !d.boxes[id]);
  if (!out.length) return d;
  const boxes: Record<Id, Box> = { ...d.boxes, ...Object.fromEntries(out.map(([id, h]) => [id, h.box])) },
    key = shape(setUp, width, d.tree),
    all = Object.keys(boxes).sort().join(),
    as = [known.get(s)?.get(key), ...out.map(([, h]) => shape(setUp, width, h.bare) === key && { bare: h.bare, whole: h.stood })].find(
      (p) => p && ids(p.whole).sort().join() === all,
    );
  if (as) {
    // Another tab may have been opened since.
    const was = groups(as.bare);
    return { tree: groups(d.tree).reduce((t, g, i) => (was[i]!.on === g.on ? t : show(t, g.on)), as.whole), boxes };
  }
  let tree = d.tree;
  const stood: Record<Id, Box> = { ...d.boxes },
    know = knows(boxes, s.kinds);
  for (const [id, h] of out) {
    const to =
      again(h.stood, tree, id, s.rect, know) ??
      suited({ tree, boxes: stood }, id, h.box.kind, s.rect, know) ??
      behind(tree, id, s.rect, know);
    if (!to) continue;
    tree = to;
    stood[id] = h.box;
  }
  pair(s, setUp, width, d.tree, tree);
  return { tree, boxes: stood };
}
/**
 * What is kept, and what another tab sees: a panel in a window of its own stands in its place there. A browser that ends in the middle of it asks nobody
 * first, and the panel was gone from the desk for good. Only this window shows the desk without it (`bare` in `between-tabs.ts`). The same object when
 * nothing is out.
 */
export function whole(s: Store, d = s.read().desks): Desks {
  if (!s.homes.size) return d;
  const { width: here, area } = s.read();
  let changed = false;
  const all = d.all.map((one) => {
    let at = one.at;
    for (const width of new Set([...s.homes.values()].flatMap((h) => (h.setUp === one.id ? [h.width] : [])))) {
      // Back to how it came, a ready desk keeps nothing at this width, but what was added to it is still out.
      const now = at[width] ?? (one.id === d.on && width === here && one.made ? asKept(deskAt(one, area.w, area.h, s.kinds)) : undefined),
        full = now && housed(s, one.id, width, now);
      if (full && full !== now) at = { ...at, [width]: full };
    }
    if (at === one.at) return one;
    changed = true;
    return { ...one, at };
  });
  return changed ? { ...d, all } : d;
}
/** How its desk stands once this one is home and the others that are out stay out. */
function back(s: Store, id: Id, h: Out, d: Desk): Node | null {
  const full = housed(s, h.setUp, h.width, d);
  if (!full.boxes[id]) return null;
  const rest = outOf(s, h.setUp, h.width).flatMap(([one]) => (one === id || d.boxes[one] ? [] : [one]));
  if (!rest.length) return full.tree;
  const tree = without(full.tree, rest, knows(full.boxes, s.kinds));
  if (tree) pair(s, h.setUp, h.width, tree, full.tree);
  return tree;
}
// The desk before Own window has the chart (or was never saved). Later layouts have a gap.
// In both cases use the same chart that survives a crash, never a borrowed account's market.
export function returnChart(s: Store, desks: Desks, id: Id, h: Out, original?: Desk): Desks {
  const target = desks.all.find((one) => one.id === h.setUp),
    kept = target?.at[h.width],
    d = kept ?? original;
  if (!target || !d || (!kept && original?.boxes[id] === h.box)) return desks;
  if (original ? d.boxes[id]?.kind !== 'chart' : d.boxes[id]) return desks;
  const tree = original ? d.tree : back(s, id, h, d);
  if (!tree) return desks;
  const boxes = { ...d.boxes, [id]: h.box };
  return { ...save({ ...desks, on: h.setUp }, h.width, { tree, boxes }), on: desks.on };
}
/** Its window closed. Home is the desk it left, also when another one stands here now. Null when it has no place there, or stands there already. */
export function home(s: Store, id: Id, b: Box): Desks | null {
  const { desks, desk, setUp, width } = s.read(),
    h = s.homes.get(id),
    to = h?.whose === s.others ? (desks.all.find((x) => x.id === h.setUp) ?? setUp) : undefined;
  if (!h || !to) return null;
  const kept = to.at[h.width],
    d = to.id === setUp.id && h.width === width ? { ...desk, tree: (kept ?? desk).tree } : kept,
    tree = d && !d.boxes[id] ? back(s, id, h, d) : null;
  if (!d || !tree) return null;
  // On somebody else's account the market in it is a pick, like in every other small chart there.
  const lent = s.lent && b.link === 0 && b.market && b.market !== h.box.market;
  if (lent) s.picks(to.id).set(id, b.market!);
  const boxes = { ...d.boxes, [id]: lent ? h.box : b };
  return { ...save({ ...desks, on: to.id }, h.width, { tree, boxes }), on: desks.on };
}
/** Undo of Own window: that window closes, and its chart is back. Null when it isn't out any more, or belongs to another person. */
export function closed(s: Store, { id, home: h, desk }: NonNullable<Step['chartWindow']>, desks: Desks, to: Step[]): Desks | null {
  if (s.homes.get(id) !== h || h.whose !== s.others) return null;
  const away = s.read().away[id];
  if (s.lent && away?.link === 0 && away.market && away.market !== h.box.market) s.picks(h.setUp).set(id, away.market);
  const next = returnChart(s, desks, id, h, desk);
  // Undo closes the window. Redo of a later layout edit must not bring back its empty slot.
  to.pop();
  for (const later of to) later.desks = returnChart(s, later.desks, id, h);
  return next;
}
/** `passing`, also for the charts of this desk that stand in a window of their own: they come home to it with the market they show. */
export function beside(s: Store, next: Desk, shows: Shows): Desk {
  const { desk, away, setUp } = s.read(),
    out = Object.entries(away).filter(([id]) => {
      const h = s.homes.get(id);
      return h?.setUp === setUp.id && h.whose === s.others && !desk.boxes[id] && !next.boxes[id];
    }),
    also = Object.fromEntries(out),
    all = passing({ ...desk, boxes: { ...desk.boxes, ...also } }, { ...next, boxes: { ...next.boxes, ...also } }, shows),
    boxes = { ...all.boxes };
  for (const [id, b] of out) {
    const { passed } = boxes[id]!,
      h = s.homes.get(id)!;
    delete boxes[id];
    if (!passed || passed === b.passed) continue;
    h.box = { ...h.box, passed };
    s.now = { ...s.now, away: { ...s.now.away, [id]: { ...b, passed } } };
  }
  return { ...all, boxes };
}
/** Something changed inside its own window: that is kept at once, and not only when the window closes. */
export function inside(s: Store, id: Id, change: Partial<Box>, byHand: boolean): void {
  const h = s.homes.get(id),
    { market: _picked, ...rest } = change,
    // A market that was picked on somebody else's account is not the person's own.
    mine: Partial<Box> = s.lent && change.link === undefined ? rest : change;
  if (h?.whose !== s.others || !Object.keys(mine).length) return;
  h.box = { ...(mine.market === undefined ? h.box : itsOwn(h.box)), ...mine };
  const { turned, desks } = s.read();
  if (!turned) s.set({ desks: s.keep(desks, byHand) });
}
