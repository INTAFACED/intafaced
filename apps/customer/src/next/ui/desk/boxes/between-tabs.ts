/**
 * Two tabs keep the same desks in one place. Each writes only what its own hand changed, onto what the browser holds by then, so a layout that was saved,
 * changed or deleted in one is never undone by the next save in the other.
 *
 * A busy tab may still read what was there before the other one wrote. So every write says which writes of which tab it knows (`by`). A tab that hears of
 * one that doesn't know its last changes makes them once more on top of it.
 */
import { FIRST } from '../chart/first.ts';
import { type Box, type Desk, type Desks, freeName, kinds, knows, read, type SetUp, type Width, asKept, deskAt, written } from './desks.ts';
import type { Store } from './store.ts';
import { pair, whole as wholeOf } from './own-place.ts';
import { groupOf, groups, type Id, ids, isGroup, type Node, plant, show, without } from './layout.ts';

export { beside, home, housed, inside, returnChart, whole } from './own-place.ts';
export { away, openRoom } from './window.ts';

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
const left = (a: Box | undefined, b: Box | undefined): boolean => {
  const own = (x: Box | undefined): unknown => x && { ...x, found: undefined, passed: undefined };
  return same(own(a), own(b));
};

/** A list that both changed, one thing at a time: what either took away goes, what either added stays, and one that both changed is the last hand's. */
function list(was: unknown, mine: unknown, there: unknown): unknown[] {
  const [w, m, t] = [was, mine, there].map(
      (x) => new Map((Array.isArray(x) ? x : []).map((one: unknown) => [(one as { key?: unknown } | null)?.key ?? one, one])),
    ) as [Map<unknown, unknown>, Map<unknown, unknown>, Map<unknown, unknown>],
    all = [...t].flatMap(([k, one]) => (m.has(k) ? [same(w.get(k), m.get(k)) ? one : m.get(k)] : w.has(k) ? [] : [one]));
  return [...all, ...[...m].filter(([k]) => !w.has(k) && !t.has(k)).map(([, one]) => one)];
}
/**
 * One box that both changed. In a chart its time, its look and each of its studies count by themselves: an RSI added in one tab stays when the other one
 * turns the same chart to 5 minutes. Any other box is the last hand's.
 */
function box(was: Box, mine: Box, there: Box): Box {
  if (mine.kind !== 'chart' || there.kind !== 'chart') return mine;
  // The first change to a chart is kept with all that a chart begins with, and none of that is a choice.
  const said = (b: Box): Record<string, unknown> => ({ ...FIRST, ...(b.chosen as object | null | undefined) }),
    [w, m, t] = [said(was), said(mine), said(there)],
    chosen = { ...t };
  for (const k of new Set([...Object.keys(w), ...Object.keys(m)])) {
    if (same(w[k], m[k])) continue;
    if (k === 'studies') chosen[k] = list(w[k], m[k], t[k]);
    // A chart compares with four markets at most.
    else if (k === 'vs') chosen[k] = list(w[k], m[k], t[k]).slice(-4);
    else chosen[k] = m[k];
  }
  return { ...(left({ ...was, chosen: null }, { ...mine, chosen: null }) ? there : mine), chosen };
}
/** One desk that both changed. What is in a box counts by itself, so only the same thing in a box, or the same place, goes to the last hand. */
function desk(was: Desk, mine: Desk, there: Desk): Desk {
  const moved = (d: Desk, sizes: boolean): boolean => !same(stands(was.tree, sizes), stands(d.tree, sizes)),
    // An edge that was pulled here never takes away a box that was added there.
    frame = moved(mine, false) || (moved(mine, true) && !moved(there, false)) ? mine : there,
    other = frame === mine ? there : mine,
    boxes: Record<Id, Box> = { ...frame.boxes };
  for (const [id, b] of Object.entries(other.boxes))
    if (boxes[id] && !left(was.boxes[id], b)) {
      const [w, m, t] = [was.boxes[id], mine.boxes[id], there.boxes[id]];
      if (left(w, m)) boxes[id] = t!;
      else boxes[id] = w && t && !left(w, t) ? box(w, m!, t) : m!;
    }
  // Charts closed in either tab stay passed over, whichever box won.
  for (const [id, b] of Object.entries(boxes)) {
    const passed = [...new Set([...(mine.boxes[id]?.passed ?? []), ...(there.boxes[id]?.passed ?? [])])];
    if (passed.length && b.kind === 'chart' && b.link === 0 && !b.hand) boxes[id] = { ...b, passed };
  }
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
interface Stood {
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
function carry(was: Desks, mine: Desks, there: Desks, { revive = true, stood }: { revive?: boolean; stood?: Stood } = {}): Desks {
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
function shown(there: Desks, here: Desks, on: string | null): Desks {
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
const alike = (a: Desks, b: Desks): boolean => same(a.all, b.all) && same(a.gone, b.gone) && same(a.links, b.links);

// ---------------------------------------------------------------- one tab and what the browser holds

/** A look at what a scan found is never kept. */
const own = (d: Desks): Desks => (d.all.some((s) => s.research) ? { ...d, all: d.all.filter((s) => !s.research) } : d);

/**
 * What this window shows of `d`: the desks as they are kept, without the panels that stand in a window of their own here. `like`: the desks as they stood
 * here so far. One that is the same as before stays exactly as it was.
 */
function bare(s: Store, d: Desks, like: Desks): Desks {
  const whole = wholeOf(s, like);
  if (whole === like) return d;
  const all = d.all.map((one) => {
    const [here, full] = [find(like.all, one.id), find(whole.all, one.id)];
    if (!here || !full || here === full) return one;
    const at: SetUp['at'] = { ...one.at };
    for (const w of Object.keys(full.at) as Width[]) {
      const [h, f, now] = [here.at[w], full.at[w]!, one.at[w]];
      if (h === f || !now) continue;
      if (same(now, f)) {
        if (h) at[w] = h;
        else delete at[w];
        continue;
      }
      for (const id of Object.keys(f.boxes)) if (!now.boxes[id] && h && !h.boxes[id]) s.homes.delete(id);
      const out = Object.keys(now.boxes).filter((id) => f.boxes[id] && h && !h.boxes[id]),
        tree = out.length ? without(now.tree, out, knows(now.boxes, s.kinds)) : null;
      if (!tree) continue;
      pair(s, one.id, w, tree, now.tree);
      at[w] = { tree, boxes: Object.fromEntries(Object.entries(now.boxes).filter(([id]) => !out.includes(id))) };
    }
    return { ...one, at };
  });
  return { ...d, all };
}

type By = Readonly<Record<string, number>>;
/** How long a tab makes sure that the others know a change of its own. */
const SURE_MS = 30_000;
/** So many tabs are remembered in what is kept. */
const TABS = 8;
interface Page {
  id: string;
  n: number;
  /** `Store.others` as it was: the changes below are of that person alone. */
  whose: number;
  last: { n: number; at: number; again(d: Desks): Desks }[];
}
const pages = new WeakMap<Store['rooms'], Page>();
function pageOf(s: Store): Page {
  let page = pages.get(s.rooms);
  // Another person, another name: no two people's lists ever know one and the same tab.
  if (page?.whose !== s.others)
    pages.set(s.rooms, (page = { id: Math.random().toString(36).slice(2, 10), n: 0, whose: s.others, last: [] }));
  return page;
}
function byOf(raw: unknown): By {
  const by = (raw as { by?: unknown } | null | undefined)?.by;
  return typeof by === 'object' && by !== null
    ? Object.fromEntries(Object.entries(by).filter((one): one is [string, number] => Number.isSafeInteger(one[1])))
    : {};
}
const covers = (a: By, b: By): boolean => Object.entries(b).every(([id, n]) => (a[id] ?? 0) >= n);
const missing = (page: Page, by: By): Page['last'] => page.last.filter((x) => x.n > (by[page.id] ?? 0) && Date.now() - x.at < SURE_MS);

const parsed = new WeakMap<object, Desks>();
/** The desks in what is kept, or null when nothing of it can be read. */
function desksIn(raw: unknown, s: Store): Desks | null {
  if (!Array.isArray((raw as { all?: unknown } | null | undefined)?.all)) return null;
  const known = parsed.get(raw as object);
  if (known) return known;
  const { desks, hurt } = read(raw, s.kinds),
    named = new Set((raw as { all: ({ id?: unknown } | null)[] }).all.map((x) => x?.id)),
    // One that can't be read there any more is not one that somebody deleted.
    whole = hurt ? s.seen.all.filter((x) => named.has(x.id) && !find(desks.all, x.id)) : [],
    out = { ...desks, all: [...desks.all, ...whole] };
  parsed.set(raw as object, out);
  return out;
}
const raw = (s: Store): unknown => {
  const now = s.kept?.read();
  return now && 'value' in now ? now.value : undefined;
};
/** The other windows of this page are told by `follow`. */
function quietly(s: Store, does: () => void): void {
  s.rooms.at = 'look';
  try {
    does();
  } finally {
    s.rooms.at = null;
  }
}
function write(s: Store, page: Page, file: Desks, by: By): void {
  const { [page.id]: _mine, ...others } = by,
    all = { ...Object.fromEntries(Object.entries(others).slice(1 - TABS)), [page.id]: page.n },
    now = { ...(written(file) as object), by: all };
  parsed.set(now, file);
  for (const one of new Set([s, ...s.rooms.desks])) one.mine = now;
  quietly(s, () => s.kept?.set(now));
}
/** The steps back know nothing of the other tab yet: without this, one of them would take away what was saved there. */
function rebase(s: Store, was: Desks, now: Desks): void {
  if (alike(was, now)) return;
  const on = <T extends { desks: Desks }>(step: T): T => ({ ...step, desks: carry(was, now, step.desks) });
  s.past = s.past.map(on);
  s.later = s.later.map(on);
  if (s.now.turned) s.now = { ...s.now, turned: on(s.now.turned) };
}
/** Writes what a hand changed in this window onto what the browser has by now, and says which desks the window has from then on. */
export function keep(s: Store, next: Desks, byHand: boolean): Desks {
  const page = pageOf(s);
  quietly(s, () => s.kept?.look?.());
  const now = raw(s) ?? s.mine,
    by = byOf(now),
    heard = desksIn(now, s),
    there = heard && missing(page, by).reduce((d, x) => x.again(d), heard),
    was = s.seen,
    { setUp, width, desk, desks: old, area } = s.read(),
    stands = next.on === old.on ? next.on : null,
    whole = wholeOf(s, next),
    mine = own(whole),
    ready = (id: string): Desk | null => {
      const one = find(old.all, id);
      return one?.made ? asKept(deskAt({ ...one, at: {}, before: {} }, area.w, area.h, s.kinds)) : null;
    },
    how = { revive: byHand, stood: { id: setUp.id, width, desk: asKept(desk), ready } },
    out = there ? carry(was, mine, there, how) : mine;
  if (there) rebase(s, was, shown(there, was, stands));
  const front = s.front ?? s.left ?? next.on,
    on = find(next.all, front)?.research?.from ?? front,
    file = { ...out, on: find(out.all, on) ? on : out.on },
    view = shown(file, whole, stands);
  s.unjoined = false;
  s.seen = own(view);
  page.n += 1;
  page.last = [
    ...page.last.filter((x) => Date.now() - x.at < SURE_MS),
    { n: page.n, at: Date.now(), again: (d) => carry(was, mine, d, how) },
  ];
  write(s, page, file, by);
  for (const other of s.rooms.desks) if (other !== s) follow(other, was, mine, file);
  return bare(s, view, next);
}
/** Another window of this page changed something: the same here, and what it found of another tab. */
function follow(s: Store, was: Desks, mine: Desks, file: Desks): void {
  const { desks } = s.read(),
    here = (d: Desks): Desks => shown(file, carry(was, mine, d), desks.on),
    next = bare(s, here(wholeOf(s, desks)), desks),
    seen = own(here(s.seen));
  rebase(s, s.seen, seen);
  s.seen = seen;
  s.take({ ...next, on: file.on });
}
/** What was changed here before this file came, while another tab had written. */
export function late(s: Store): void {
  if (s.unjoined) s.set({ desks: keep(s, s.read().desks, true) });
}
/** Hears of every write of another tab, and makes sure that it knows the last changes of this one. */
export function joins(s: Store): () => void {
  late(s);
  if (typeof window === 'undefined') return () => {};
  const hear = ({ key, newValue }: StorageEvent): void => {
    const page = pageOf(s);
    if (!key?.endsWith('.desk:boxes') || !newValue || !page.last.length) return;
    let told: unknown;
    try {
      told = JSON.parse(newValue);
    } catch {
      return;
    }
    quietly(s, () => s.kept?.look?.());
    const now = raw(s),
      [mine, theirs] = [byOf(now), byOf(told)],
      // Everybody's list lies in this browser. It is this person's when it is what lies there now, or when both know one tab.
      ours = Object.keys(theirs).some((id) => id in mine) || JSON.stringify(now) === newValue,
      from = covers(mine, theirs) ? now : told,
      lost = ours ? missing(page, byOf(from)) : [],
      desks = lost.length ? desksIn(from, s) : null;
    if (!desks) return;
    const by = Object.fromEntries(
      [...new Set([...Object.keys(mine), ...Object.keys(theirs)])].map((id) => [id, Math.max(mine[id] ?? 0, theirs[id] ?? 0)]),
    );
    write(
      s,
      page,
      lost.reduce((d, x) => x.again(d), desks),
      by,
    );
  };
  window.addEventListener('storage', hear);
  return () => window.removeEventListener('storage', hear);
}
