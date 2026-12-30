/**
 * Two tabs keep the same desks in one place. Each writes only what its own hand changed, onto what the browser holds by then, so a layout that was saved,
 * changed or deleted in one is never undone by the next save in the other.
 */
import { type Box, type Desk, type Desks, freeName, kinds, knows, type SetUp, type Width } from './desks.ts';
import { groupOf, groups, type Id, ids, isGroup, type Node, plant, show, without } from './layout.ts';

/** Whether both hold the same. A key that says `undefined` is not written, so it counts as absent. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b || Array.isArray(a) !== Array.isArray(b)) return false;
  const x = a as Record<string, unknown>,
    y = b as Record<string, unknown>;
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => same(x[k], y[k]));
}
const find = (all: readonly SetUp[], id: string): SetUp | undefined => all.find((s) => s.id === id);

/** Which boxes stand where, whatever tab is open, and with `sizes` also how large. */
const stands = (n: Node, sizes: boolean): unknown =>
  isGroup(n) ? { g: n.g, tabs: n.tabs } : { dir: n.dir, sizes: sizes && n.sizes, parts: n.parts.map((p) => stands(p, sizes)) };

/** Whether a hand changed nothing in a box. What the desk itself found to show there is no choice of anybody. */
const left = (a: Box | undefined, b: Box | undefined): boolean => same(a && { ...a, found: undefined }, b && { ...b, found: undefined });

/** One desk that both changed. What is in a box counts by itself, so only the same box, or the same place, goes to the last hand. */
function desk(was: Desk, mine: Desk, there: Desk): Desk {
  const moved = (d: Desk, sizes: boolean): boolean => !same(stands(was.tree, sizes), stands(d.tree, sizes)),
    // An edge that was pulled here never takes away a box that was added there.
    frame = moved(mine, false) || (moved(mine, true) && !moved(there, false)) ? mine : there,
    other = frame === mine ? there : mine,
    boxes: Record<Id, Box> = { ...frame.boxes };
  for (const [id, b] of Object.entries(other.boxes))
    if (boxes[id] && !left(was.boxes[id], b) && (other === mine || left(was.boxes[id], mine.boxes[id]))) boxes[id] = b;
  let tree = frame.tree;
  if (frame === there) {
    for (const g of groups(mine.tree)) if (groupOf(was.tree, g.on)?.on !== g.on) tree = show(tree, g.on);
    return { tree, boxes };
  }
  // Both added or closed boxes. What was closed there and left alone here goes, what was added there comes behind a tab.
  const know = knows({ ...there.boxes, ...boxes }, kinds),
    bar = (id: Id): boolean => know(id).tall !== undefined,
    shut = Object.keys(boxes).filter((id) => was.boxes[id] && !there.boxes[id] && left(was.boxes[id], mine.boxes[id])),
    less = shut.length ? without(tree, shut, know) : tree;
  if (less) {
    tree = less;
    for (const id of shut) delete boxes[id];
  }
  for (const id of ids(there.tree)) {
    if (was.boxes[id] || boxes[id] || bar(id)) continue;
    const beside = groupOf(there.tree, id)!.tabs,
      free = groups(tree).filter((g) => !g.tabs.some(bar)),
      to =
        free.find((g) => g.tabs.some((t) => beside.includes(t))) ??
        free.find((g) => g.tabs.some((t) => boxes[t]!.kind === 'positions')) ??
        free.at(-1);
    if (!to) continue;
    tree = plant(tree, to.g, { ...to, tabs: [...to.tabs, id] }, know);
    boxes[id] = there.boxes[id]!;
  }
  return { tree, boxes };
}
/** A ready desk that nobody changed is not kept. This is how it stood before the hand, and how one of them comes (`ready`). */
export interface Stood {
  id: string;
  width: Width;
  desk: Desk;
  ready?(id: string): Desk | null;
}
function setUp(was: SetUp, mine: SetUp, there: SetUp, stood?: Stood): SetUp {
  if (same(was, mine)) return there;
  if (same(was, there) || mine.id === 'said') return mine;
  const at: SetUp['at'] = { ...there.at },
    before: NonNullable<SetUp['before']> = { ...there.before };
  for (const w of new Set([was, mine].flatMap((s) => [...Object.keys(s.at), ...Object.keys(s.before ?? {})])) as Set<Width>) {
    const [b, m, t] = [was.at[w] ?? (stood?.id === was.id && stood.width === w ? stood.desk : undefined), mine.at[w], there.at[w]];
    if (!same(was.at[w], m)) {
      // The first change undone, or the desk put back: only what was changed here goes, not what the other tab did to it since.
      const to = m ?? (b && t && !same(b, t) && stood?.width === w ? stood.ready?.(was.id) : null);
      if (!to) delete at[w];
      else at[w] = b && t ? desk(b, to, t) : to;
    }
    if (!same(was.before?.[w], mine.before?.[w])) {
      if (mine.before?.[w]) before[w] = mine.before[w];
      else delete before[w];
    }
  }
  return { ...there, name: was.name === mine.name ? there.name : mine.name, at, before };
}
/** One more in the list, behind the one it stands behind in `like`. */
function put(all: readonly SetUp[], one: SetUp, like: readonly SetUp[]): SetUp[] {
  const i = like.findIndex((s) => s.id === one.id),
    ahead = i === like.length - 1 ? undefined : like.slice(0, i).findLast((s) => find(all, s.id)),
    to = ahead ? all.findIndex((s) => s.id === ahead.id) + 1 : all.length;
  return [...all.slice(0, to), one, ...all.slice(to)];
}
/**
 * What changed from `was` to `mine`, done to `there`. `revive`: a desk that is deleted there comes back when it was changed here. Without it, it stays
 * deleted: to look at another tab of it says nothing about keeping it.
 */
export function carry(was: Desks, mine: Desks, there: Desks, { revive = true, stood }: { revive?: boolean; stood?: Stood } = {}): Desks {
  let all = there.all.flatMap((t): SetUp[] => {
    const b = find(was.all, t.id),
      m = find(mine.all, t.id);
    return m ? [b ? setUp(b, m, t, stood) : same(m, t) ? t : m] : b ? [] : [t];
  });
  for (const m of mine.all) {
    const b = find(was.all, m.id);
    if (!find(there.all, m.id) && !(b && (!revive || same(b, m)))) all = put(all, m, mine.all);
  }
  // Two tabs may give two desks one name.
  for (const m of mine.all) {
    if (find(was.all, m.id)?.name === m.name || !find(all, m.id)) continue;
    const others = all.filter((s) => s.id !== m.id);
    if (others.some((s) => s.name.toLowerCase() === m.name.toLowerCase())) {
      const name = freeName({ ...there, all: others }, m.name);
      all = all.map((s) => (s.id === m.id ? { ...s, name } : s));
    }
  }
  const links = { ...there.links };
  for (const k of new Set([...Object.keys(was.links), ...Object.keys(mine.links)])) {
    const to = mine.links[k];
    if (was.links[k] === to) continue;
    if (to === undefined) delete links[k];
    else links[k] = to;
  }
  // The other tab may have changed it since: what comes back later is its last state.
  const gone = mine.gone.filter((s) => !find(was.gone, s.id) && !find(there.gone, s.id)).map((s) => find(there.all, s.id) ?? s);
  return {
    ...there,
    on: find(all, there.on) ? there.on : all[0]!.id,
    all,
    gone: [...there.gone, ...gone].filter((s) => !find(all, s.id)).slice(-8),
    links,
  };
}
/**
 * What a window shows of `there`: everything, except that nothing moves under somebody's hands. The desk that stands here (`on`) and the markets of the
 * groups stay as they are in `here`: an order somebody is typing never turns to another market because of another tab.
 */
export function shown(there: Desks, here: Desks, on: string | null): Desks {
  const mine = on === null ? undefined : find(here.all, on),
    theirs = mine && find(there.all, mine.id);
  const all = !mine
    ? there.all
    : !theirs
      ? put(there.all, mine, here.all)
      : same(mine, theirs)
        ? there.all
        : there.all.map((s) => (s !== theirs ? s : mine.name === s.name ? mine : { ...mine, name: s.name }));
  return { ...there, all, links: here.links, on: find(all, here.on) ? here.on : there.on };
}
export const alike = (a: Desks, b: Desks): boolean => same(a.all, b.all) && same(a.gone, b.gone) && same(a.links, b.links);
