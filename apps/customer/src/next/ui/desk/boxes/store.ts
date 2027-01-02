/** The desks of this person in this window: what stands, what was before, and what is kept. React only draws what `read` says. */
import type { Step as CandleStep, Known, Live, MarketId } from '../../../plug.ts';
import {
  around,
  asItCame,
  asKept,
  type Box,
  type Boxes,
  bringBack,
  charts,
  comesTo,
  type Desk,
  type Desks,
  deskAt,
  desksOn,
  filled,
  first,
  itsOwn,
  type Kinds,
  knows,
  type Link,
  passing,
  read,
  ready,
  remember,
  save,
  type SetUp,
  type Shows,
  small,
  type Width,
  widthOf,
  withCharts,
  written,
} from './desks.ts';
import {
  add,
  even,
  freeId,
  groupOf,
  groups,
  type Id,
  ids,
  type Know,
  move,
  type Node,
  next as beside,
  pull,
  type Rect,
  settle,
  show,
  type Side,
  type Spot,
  stand,
  swap,
  without,
} from './layout.ts';
import { KINDS, ofMarket, sends } from './kinds.ts';
import { choices, ChartSteps, turned, type Chose } from './chart-steps.ts';
import { nth, type Way } from '../doing.ts';
import { changed } from '../chart/names.ts';

export interface Now {
  desks: Desks;
  setUp: SetUp;
  desk: Desk;
  area: { w: number; h: number };
  width: Width;
  /** The box that fills the desk for now. */
  full: Id | null;
  /** Boxes that live in a window of their own, whatever desk stands here. `@` before an id means the one out there. */
  away: Readonly<Record<Id, Box>>;
  undo: string | null;
  redo: string | null;
  /** The desk is turned to one trade. This is what stood there before. */
  turned: { to: MarketId; from: MarketId; desks: Desks } | null;
  /** What is open and what is traded most has been said: a small chart without a market of its own has one now, or never will. */
  found: boolean;
  /** One line about what just happened, with the way back. */
  said: { words: string; n: number; back: boolean } | null;
}
/** `look` takes what the browser has by now: another tab may have written it a moment ago. */
type Kept = Live<unknown> & { set(next: unknown): void; look?(): void };
/** What the film's seat (`base/desk-entry.ts`) brings to its desk. */
interface Came {
  box: string | null;
  steps: readonly CandleStep[];
  sits?(): boolean;
  gotUp?(): void;
}
interface Step {
  desks: Desks;
  why: string;
  key?: string | undefined;
  at: number;
  /** It changed which markets the small charts show, so the way back brings those too. */
  charts?: ChartsWere;
  /** The particular chart window opened by this step. Its choices can change without a layout step. */
  chartWindow?: { id: Id; home: Out; desk: Desk };
  /** What stood there before it. A chart that comes back finds the market it showed. */
  stood?: Boxes;
  /** Research is a look at a copy. Undo restores even the markets that had the same panel ids. */
  research?: boolean;
  /** It only chose something on these charts, at this width: their own Undo goes back over it too. `n`: when. */
  chose?: { all: readonly Chose[]; width: Width; n: number };
}
interface ChartsWere {
  /** The desk as it was drawn. */
  desk: Desk;
  /** What each of these charts holds after the step. One that a hand has given another market since keeps that. */
  left: Readonly<Record<Id, MarketId | null>>;
  /** On somebody else's account: what was picked for this desk. */
  lent?: { all: Map<string, Map<Id, MarketId>>; picks: Map<Id, MarketId> };
}
/** What two tabs do to one list. It comes once the desk stands: nobody waits for it, and until it is here a change on top of another tab's waits too. */
let tabs: typeof import('./between-tabs.ts') | null = null;
export const withTabs = (): Promise<typeof import('./between-tabs.ts')> => import('./between-tabs.ts').then((it) => (tabs = it));
/** Where a panel belongs that stands in a window of its own, and what it holds there (`own-place.ts`). */
export interface Out {
  setUp: string;
  width: Width;
  box: Box;
  /** The desk as it left, with everything in its place, and right after. */
  stood: Node;
  bare: Node;
  /** `Store.others` as it left: another person's desks have no place for it. */
  whose: number;
}
/** What opens a window of its own comes with it. By the time somebody presses it is here, so the window opens in the press itself. */
export function withWindows(s: Store, does: (it: typeof import('./between-tabs.ts')) => void): void {
  if (tabs) does(tabs);
  else withTabs().then(does, () => s.tell('The window didn’t open. Try again.'));
}
const val = (k: Known<unknown>): unknown => ('value' in k ? k.value : undefined);

export const boxOf = (n: Now, id: Id): Box | undefined => (id[0] === '@' ? n.away[id.slice(1)] : n.desk.boxes[id]);

export class Store {
  // A detached panel stays in this store. A whole desk in another window has its own tickets, even for identical box ids.
  // `at`: one of them is at what is kept. It only looks or tells the others itself, or it writes and they listen.
  readonly rooms: { desks: Set<Store>; next: number; at: 'look' | 'write' | null };
  private readonly prefix: string;
  // Normally the same ticket survives a new arrangement. If two layouts have shown it side by side,
  // closing the detached one must not silently replace the other draft. Keep the second key until the desk closes.
  private readonly splitTickets = new Set<string>();
  panelKey(at: Id, now = this.now): string {
    const away = at[0] === '@',
      id = away ? at.slice(1) : at,
      kind = boxOf(now, at)!.kind,
      home = this.homes.get(id)?.setUp,
      desk = now.setUp.research?.from ?? now.setUp.id,
      key = id + ':' + kind;
    if (kind === 'ticket' && (away || !now.away[id] || home !== desk)) {
      const distinct = (away ? (home ?? desk) : desk) + ':' + id;
      return this.splitTickets.has(distinct) ? '~' + distinct : key;
    }
    return !away && now.away[id] ? '~' + key : key;
  }
  seat(key: string): string {
    return this.prefix + key;
  }
  private on = new Set<() => void>();
  past: Step[] = [];
  later: Step[] = [];
  /** What was done on each chart, for its own Undo. */
  readonly onCharts = new ChartSteps(this);
  private top: readonly MarketId[] = [];
  mine: unknown = undefined;
  /** The desks here as they were after the last write. What differs from it now is what a hand did here (`between-tabs.ts`). */
  seen!: Desks;
  /** Another tab wrote or a panel is out, and what was changed here since is not written yet. */
  unjoined = false;
  /** How often somebody else's desks came. What was changed before is not theirs. */
  others = 0;
  private n = 0;
  now!: Now;
  /** The market in front. The small charts show others. */
  private main: MarketId | null = null;
  /** The market of the order. What stands in a box hears its own group's from the shell, so a menu there asks here. */
  get order(): MarketId | null {
    return this.main;
  }
  /** On somebody else's account: what was picked for a small chart since, by desk and box. It never reaches the person's own layouts. */
  lent: Map<string, Map<Id, MarketId>> | null = null;
  readonly kinds: Kinds;
  kept: Kept | null;
  private topOf: () => readonly MarketId[];
  /** Set in a second window: which desk the first one shows. That one is where the person comes back to. */
  front: string | null = null;
  /** Nothing of this person's is known yet and nobody chose a desk in this window: what the account then says is open, opens. */
  private unsaid = false;
  /**
   * Whoever comes from the film, until a hand changes the desk: the kind of box they pressed there stands before its tabs, and the charts, the main one
   * first, stand on the film's times.
   */
  private came: (Came & { on: string }) | null = null;
  /** The desk of their own that the film's stands before. It is the one they come back to, unless they choose or change one here. */
  left: string | null = null;
  constructor(
    kinds: Kinds,
    kept: Kept | null,
    older: unknown,
    topOf: () => readonly MarketId[],
    from?: { on: string; opener: Store },
    initialOn?: string,
    initialArea?: { w: number; h: number },
    came?: Came,
  ) {
    this.rooms = from?.opener.rooms ?? { desks: new Set<Store>(), next: 0, at: null };
    this.prefix = from ? 'room:' + ++this.rooms.next + ':' : '';
    this.kinds = kinds;
    this.kept = kept;
    this.topOf = topOf;
    this.begins = !from && initialOn !== undefined;
    const area = initialArea && initialArea.w > 0 && initialArea.h > 0 ? initialArea : { w: 1432, h: 838 },
      raw = kept ? val(kept.read()) : null,
      { desks: saved, hurt } = this.reads(raw, area.w, older),
      none = raw === null || raw === undefined,
      sits = came?.sits?.() === true,
      desks = from
        ? { ...(tabs?.whole(from.opener) ?? from.opener.read().desks), on: from.on }
        : // Only somebody who kept nothing, or has only now come from the film, begins on `initialOn`. Everybody else comes back to the desk they left.
          (none || sits) && initialOn && saved.all.some((d) => d.id === initialOn)
          ? { ...saved, on: initialOn }
          : saved;
    if (from) this.front = from.opener.read().desks.on;
    else this.unsaid = none;
    if ((this.unsaid || sits) && came) this.came = { ...came, on: desks.on };
    if (!from && !none && desks.on !== saved.on) this.left = saved.on;
    this.mine = raw;
    this.seen = from && tabs ? from.opener.seen : desks;
    this.now = this.see({
      desks,
      area,
      full: null,
      away: {},
      turned: null,
      said: hurt ? { words: hurt, n: ++this.n, back: false } : null,
    });
  }
  /** It is somebody's own desk, and says itself where they begin. A replay and a second window are told. */
  private readonly begins: boolean;
  private reads(raw: unknown, w: number, older?: unknown): ReturnType<typeof read> {
    const { desks, hurt } = read(raw, this.kinds, { layouts: older });
    return { desks: this.begins ? comesTo(raw, desks, w) : desks, hurt };
  }
  read = (): Now => this.now;
  watch = (f: () => void): (() => void) => {
    this.on.add(f);
    return () => {
      this.on.delete(f);
    };
  };
  /** How often the desk changed without a hand on it. */
  brought = 0;
  /** Another person, or the account that has only now answered. What another tab wrote is taken as this one writes (`keep`). */
  listen(): () => void {
    this.rooms.desks.add(this);
    const hear = (): void => {
      const { at } = this.rooms,
        raw = val(this.kept!.read());
      if (at === 'look' || raw === this.mine || raw === undefined) return;
      if (!at) {
        // Somebody else's desks from here on: no way back may bring the ones before into them.
        this.past = [];
        this.later = [];
        this.onCharts.clear();
        this.unjoined = false;
        this.others += 1;
        this.now = { ...this.now, turned: null, undo: null, redo: null };
      }
      const alike = JSON.stringify(raw) === JSON.stringify(this.mine);
      this.mine = raw;
      if (alike) return;
      const { desks, hurt } = this.reads(raw, this.now.area.w);
      this.seen = desks;
      this.take(desks, raw !== null, hurt);
    };
    const stop = this.kept?.watch(hear) ?? (() => {});
    // Nobody listened while the desk was put away.
    if (this.kept) hear();
    let off: (() => void) | null = () => {};
    withTabs().then(
      (it) => off && (off = it.joins(this)),
      () => {},
    );
    return () => {
      this.rooms.desks.delete(this);
      stop();
      off?.();
      off = null;
    };
  }
  take(desks: Desks, some = true, hurt: string | null = null): void {
    if (this.front) this.front = desks.on;
    const sits = this.came?.sits?.() === true,
      stays = (sits || !(this.unsaid && some)) && desks.all.some((s) => s.id === this.now.desks.on);
    this.unsaid = false;
    this.left = sits && stays && some && desks.on !== this.now.desks.on ? desks.on : null;
    if (!sits || !stays) this.came = null;
    this.brought += 1;
    this.set({
      desks: stays ? { ...desks, on: this.now.desks.on } : desks,
      said: hurt ? { words: hurt, n: ++this.n, back: false } : this.now.said,
    });
  }
  private see(x: Omit<Now, 'setUp' | 'desk' | 'width' | 'undo' | 'redo' | 'found'>): Now {
    if (!this.top.length) this.top = this.topOf();
    const setUp = desksOn(x.desks),
      width = widthOf(x.area.w),
      was = this.now?.setUp.id === setUp.id ? this.now.desk.boxes : undefined,
      made = deskAt(setUp, x.area.w, x.area.h, this.kinds),
      desk = filled(setUp.at[width] === undefined ? this.seated(made, setUp.id) : made, {
        ...this.shows(setUp.id),
        out: this.outside(x.away, setUp, made),
        ...(was && !this.anew ? { was } : {}),
      });
    return {
      ...x,
      setUp,
      desk,
      width,
      found: this.top.length > 0,
      full: x.full && ids(desk.tree).includes(x.full) ? x.full : null,
      undo: this.past.at(-1)?.why ?? null,
      redo: this.later.at(-1)?.why ?? null,
    };
  }
  /** What the small charts of this desk show that stand in a window of their own. They come home with it, so no other chart takes it meanwhile. */
  private outside(away: Now['away'], setUp: SetUp, desk: Desk): MarketId[] {
    const on = setUp.research?.from ?? setUp.id;
    return Object.entries(away).flatMap(([id, b]) => {
      const home = this.homes.get(id),
        ours = home?.setUp === on && home.whose === this.others && !desk.boxes[id];
      return ours && b.kind === 'chart' && b.link === 0 && b.market ? [b.market] : [];
    });
  }
  private seated(desk: Desk, on: string): Desk {
    const came = this.came;
    if (!came) return desk;
    const id = ids(desk.tree).find((x) => desk.boxes[x]?.kind === came.box),
      boxes = { ...desk.boxes };
    if (on === came.on)
      came.steps.forEach((step, i) => {
        const chart = boxes[`chart${i + 1}`];
        if (chart) boxes[`chart${i + 1}`] = { ...chart, chosen: { ...(chart.chosen as object), step } };
      });
    return { tree: id ? show(desk.tree, id) : desk.tree, boxes };
  }
  picks(desk: string): Map<Id, MarketId> {
    const all = this.lent ?? new Map<string, Map<Id, MarketId>>(),
      one = all.get(desk) ?? new Map<Id, MarketId>();
    all.set(desk, one);
    return one;
  }
  /** On somebody else's account: what each small chart keeps its market before (`Box.passed`), by desk. It goes with `lent`. */
  private over: Record<string, Map<Id, readonly MarketId[]>> = {};
  private shows(desk: string): Shows {
    return {
      top: this.top,
      main: this.main,
      ...(this.lent ? { lent: this.picks(desk), passed: (this.over[desk] ??= new Map()) } : {}),
    };
  }
  /** `next` as it stands once a hand has made it out of the desk that stands here. */
  private after(next: Desk): Desk {
    const { desk, away, setUp } = this.now,
      shows = this.shows(setUp.id),
      marked = (this.homes.size && tabs?.beside(this, next, shows)) || passing(desk, next, shows);
    // Kept with the markets it is about to show, so that a reload gives each chart the same one.
    return asKept(filled(asKept(marked), { ...shows, out: this.outside(away, setUp, next), was: desk.boxes }));
  }
  /** Another market came in front, or the desk has only now come up. `lent`: it shows somebody else's account. */
  face(main: MarketId, lent = false): void {
    if (this.main === main && !!this.lent === lent) return;
    // The first time, and on another account, nothing stood there that somebody was looking at.
    this.anew = this.main === null || !!this.lent !== lent;
    this.main = main;
    if (!!this.lent !== lent) {
      this.lent = lent ? new Map() : null;
      this.over = {};
    }
    // A trade that was opened or closed since counts from here on. Under somebody's eyes nothing changes by itself.
    const top = this.met ? this.topOf() : [];
    if (top.length) this.top = top;
    if (JSON.stringify(this.see(this.now).desk) !== JSON.stringify(this.now.desk)) this.set({});
    this.anew = false;
  }
  private anew = false;
  private met = false;
  /** An account may answer after the desk stands. The first time it says what is open, the charts beside the main one show that; from then on they stay. */
  meet(known: boolean): void {
    if (this.met || (!known && this.top.length)) return;
    const top = this.topOf();
    if (!top.length) return;
    this.met = known;
    if (top.join() === this.top.join()) return;
    this.top = top;
    this.anew = true;
    this.set({});
    this.anew = false;
  }
  /** The small charts in sight as they will stand once somebody sees this desk with `main` in front. Asking chooses nothing. */
  soon(main: MarketId): (Box & { market: MarketId })[] {
    if (this.lent) return [];
    const { tree } = this.now.desk,
      { boxes } = filled(asKept(this.now.desk), { top: this.topOf(), main });
    return groups(tree)
      .map((g) => boxes[g.on]!)
      .filter((b): b is Box & { market: MarketId } => b.kind === 'chart' && b.link === 0 && !!b.market);
  }
  set(x: Partial<Now>): void {
    const before = this.now;
    // A scan result can't be revisited like a saved desk. Rerun it to get today's matches.
    if (x.desks?.all.some((s) => s.research && s.id !== x.desks!.on))
      x = { ...x, desks: { ...x.desks, all: x.desks.all.filter((s) => !s.research) } };
    this.now = this.see({ ...before, ...x });
    for (const [id, home] of this.homes) {
      const desk = this.now.setUp.research?.from ?? this.now.setUp.id;
      if (
        desk !== home.setUp &&
        this.now.away[id]?.kind === 'ticket' &&
        this.now.desk.boxes[id]?.kind === 'ticket' &&
        !this.splitTickets.has(home.setUp + ':' + id)
      )
        this.splitTickets.add(desk + ':' + id);
    }
    // The same desk is the same object, so that a box that didn't change isn't drawn again.
    if (JSON.stringify(before.desk) === JSON.stringify(this.now.desk)) this.now.desk = before.desk;
    for (const f of Array.from(this.on)) f();
  }
  /** From the film's desk to one they chose or changed: that is now the one they come back to. */
  private gotUp(): void {
    this.left = null;
    this.came?.gotUp?.();
  }
  /**
   * Writes what a hand changed here, and says which desks this window has from then on. `byHand` false: it only looked around, and that brings nothing
   * back that another tab deleted.
   */
  keep(next: Desks, byHand = true): Desks {
    this.unsaid = false;
    if (tabs) return tabs.keep(this, next, byHand);
    const { rooms, kept } = this;
    rooms.at = 'look';
    kept?.look?.();
    rooms.at = null;
    if (this.unjoined || this.homes.size || (kept && val(kept.read()) !== this.mine)) {
      this.unjoined = true;
      withTabs().then(
        (it) => it.late(this),
        () => {},
      );
      return next;
    }
    this.seen = next;
    // Which writes of other tabs this one knows goes along (`between-tabs.ts`). Without one it still says that a hand was here (`comesTo`).
    const by = (this.mine as { by?: unknown } | null | undefined)?.by ?? {};
    this.mine = { ...(written({ ...next, on: this.front ?? this.left ?? next.on }) as object), by };
    rooms.at = 'write';
    kept?.set(this.mine);
    rooms.at = null;
    return next;
  }
  get know(): Know {
    return knows(this.now.desk.boxes, this.kinds);
  }
  get rect(): Rect {
    return { x: 0, y: 0, ...this.now.area };
  }
  /** One temporary copy, with the same ticket, tabs and groups. Only a deliberate Save as keeps it. */
  research(name: string, targets: readonly { panel: Id; id: MarketId; chart: object }[]): void {
    const { desks, desk, setUp, width } = this.now,
      boxes = { ...desk.boxes },
      from = setUp.research?.from ?? setUp.id,
      original: Record<Id, Box> = {};
    if (setUp.research?.width === width) {
      for (const [panel, previous] of Object.entries(setUp.research.original)) {
        if (boxes[panel]?.kind === 'chart' && boxes[panel].link === 0) boxes[panel] = previous;
      }
    }
    for (const { panel, id, chart } of targets) {
      const box = boxes[panel]!;
      original[panel] = box;
      boxes[panel] = { kind: 'chart', link: 0, market: id, hand: true, chosen: { ...(box.chosen as object), ...chart } };
    }
    // The temporary desk normally replaces automatically chosen duplicates. Keep an existing
    // chart on its market even when the scan also puts that market on another chart.
    const matches = new Set(targets.map(({ id }) => id));
    for (const [panel, box] of Object.entries(boxes)) {
      if (box.kind === 'chart' && box.link === 0 && !box.hand && box.market && matches.has(box.market))
        boxes[panel] = { ...itsOwn(box), hand: true };
    }
    const copy: SetUp = {
      id: 'scan-view',
      name,
      made: null,
      at: { [width]: { tree: desk.tree, boxes } },
      research: { from, width, original },
    };
    this.commit({ ...desks, on: copy.id, all: [...desks.all.filter((s) => !s.research), copy] }, name, { say: true, research: true });
  }
  measure(w: number, h: number): void {
    if (w > 0 && h > 0 && (w !== this.now.area.w || h !== this.now.area.h)) this.set({ area: { w, h } });
  }
  tell(words: string, back = false): void {
    this.set({ said: { words, n: ++this.n, back } });
  }
  hush(n: number): void {
    if (this.now.said?.n === n) this.set({ said: null });
  }

  /** Everything a hand changes goes through here, and comes back with undo. Changes with one `key` in a row are one step. */
  commit(
    desks: Desks,
    why: string,
    more: { key?: string; say?: boolean; research?: boolean; chose?: readonly Chose[] | undefined } = {},
  ): void {
    const last = this.past.at(-1),
      at = Date.now();
    for (const { id } of more.chose ?? []) this.onCharts.new(id);
    if (more.key && last?.key === more.key && at - last.at < 1500) {
      if (last.chose && more.chose)
        last.chose = {
          ...last.chose,
          n: nth(),
          all: last.chose.all.map((c) => ({ ...c, is: more.chose!.find((x) => x.id === c.id)?.is ?? c.is })),
        };
    } else
      this.past.push({
        desks: this.now.desks,
        why,
        key: more.key,
        at,
        stood: this.now.desk.boxes,
        ...(more.research ? { research: true } : {}),
        ...(more.chose ? { chose: { all: more.chose, width: this.now.width, n: nth() } } : {}),
      });
    if (this.past.length > 120) this.past.shift();
    this.later = [];
    this.gotUp();
    const now = more.research ? desks : this.keep(desks);
    this.set({
      desks: now,
      ...(more.research ? { full: null } : {}),
      turned: null,
      said: more.say ? { words: why, n: ++this.n, back: true } : null,
    });
  }
  edit(why: string, change: (d: Desk, r: Rect) => Desk | null, more: { key?: string; say?: boolean } = {}): boolean {
    const d = change(this.now.desk, this.rect);
    if (!d || d === this.now.desk) return false;
    this.commit(save(this.now.desks, this.now.width, this.after(d)), why, { ...more, chose: choices(this.now.desk, d) });
    return true;
  }
  private step1(from: Step[], to: Step[]): void {
    const step = from.pop();
    if (!step) return;
    const were = step.charts,
      mine = this.now.desks.on === step.desks.on,
      back: Step = { ...step, desks: this.now.desks, stood: this.now.desk.boxes };
    if (were) back.charts = this.charted();
    // What is chosen next is a step of its own, and no part of one that came back.
    back.key = undefined;
    if (step.chose) back.chose = { ...step.chose, n: nth() };
    to.push(back);
    if (step.research) {
      this.set({ desks: { ...step.desks, links: this.now.desks.links }, full: null, said: null, turned: null });
      return;
    }
    // Undo is about where things stand. The market somebody looks at now stays.
    const live = asKept(this.now.desk).boxes;
    let desks: Desks = {
      ...step.desks,
      links: this.now.desks.links,
      all: step.desks.all.map((s) =>
        s.id !== step.desks.on
          ? s
          : {
              ...s,
              at: Object.fromEntries(
                Object.entries(s.at).map(([w, d]) => [
                  w,
                  {
                    ...d,
                    boxes: Object.fromEntries(
                      Object.entries(d.boxes).map(([id, b]) => [
                        id,
                        live[id] &&
                        live[id].link === b.link &&
                        // Another panel stood there meanwhile: its market is no choice for this chart.
                        (small(live[id]) || !small(b)) &&
                        !(were && mine && id in were.left && live[id].market === were.left[id])
                          ? { ...b, market: live[id].market }
                          : b,
                      ]),
                    ),
                  },
                ]),
              ),
            },
      ),
    };
    // A ready desk goes back to how it comes, and has to be kept to hold what a hand has picked since.
    const since = were && mine ? Object.entries(live).filter(([id, b]) => id in were.left && b.market !== were.left[id]) : [],
      { area, width } = this.now;
    if (since.length && !desksOn(desks).at[width]) {
      const made = deskAt(desksOn(desks), area.w, area.h, this.kinds),
        picked = Object.fromEntries(since),
        boxes = Object.entries(made.boxes).map(([id, b]) => [
          id,
          picked[id] ?? (were && id in were.left ? { ...b, market: were.desk.boxes[id]?.market ?? b.market } : b),
        ]);
      desks = save(desks, width, { ...made, boxes: Object.fromEntries(boxes) });
    }
    const out = step.chartWindow;
    if (tabs && out && this.homes.get(out.id) === out.home && out.home.whose === this.others) {
      const { id, home } = out,
        away = this.now.away[id];
      if (this.lent && away?.link === 0 && away.market && away.market !== home.box.market) this.picks(home.setUp).set(id, away.market);
      desks = tabs.returnChart(this, desks, id, home, out.desk);
      // Undo closes the window. Redo of a later layout edit must not bring back its empty slot.
      to.pop();
      for (const later of to) later.desks = tabs.returnChart(this, later.desks, id, home);
    }
    if (were?.lent && were.lent.all === this.lent) this.lent.set(step.desks.on, new Map(were.lent.picks));
    // The charts nobody chose a market for show again what they showed then.
    if (were && mine) this.now = { ...this.now, desk: were.desk };
    // Kept first: another tab must not take what comes back now for something that stood here all along.
    const next = this.keep(desks);
    // A small chart that comes back finds its market. The others go on showing what somebody looks at.
    if (step.stood && mine && !were && !out) {
      const now = Object.entries(this.now.desk.boxes).filter(([id, b]) => small(b) || !step.stood![id] || !small(step.stood![id]));
      this.now = { ...this.now, desk: { ...this.now.desk, boxes: { ...step.stood, ...Object.fromEntries(now) } } };
    }
    this.set({ desks: next, full: null, said: null, turned: null });
    if (back.charts) back.charts.left = this.charted().left;
  }
  /** What the small charts show now. */
  charted(): { -readonly [K in keyof ChartsWere]: ChartsWere[K] } {
    const { desk, desks } = this.now,
      all = asKept(desk).boxes;
    return {
      desk,
      left: Object.fromEntries(Object.entries(all).flatMap(([id, b]) => (b.kind === 'chart' && b.link === 0 ? [[id, b.market]] : []))),
      ...(this.lent ? { lent: { all: this.lent, picks: new Map(this.picks(desks.on)) } } : {}),
    };
  }
  undo = (): void => this.steps('back');
  redo = (): void => this.steps('ahead');
  private steps(way: Way): void {
    const back = way === 'back',
      why = back ? this.now.undo : this.now.redo,
      // On a chart it says what came or went, in the words of the chart's own Undo.
      one = (back ? this.past : this.later).at(-1)?.chose?.all[0],
      chose = one && (back ? changed(one.is, one.was) : changed(one.was, one.is));
    this.step1(back ? this.past : this.later, back ? this.later : this.past);
    if (why) this.tell(chose ? `${back ? 'Undo' : 'Redo'} · ${chose}` : `${back ? 'Undone' : 'Redone'}: ${why}`);
  }
  /** The newest step that way which only chose something on this chart, on the desk that stands here. */
  chose(id: Id, way: Way): { i: number; n: number } | undefined {
    const from = way === 'back' ? this.past : this.later,
      { desks, width } = this.now,
      i = from.findLastIndex((s) => s.chose?.width === width && s.desks.on === desks.on && s.chose.all.some((c) => c.id === id));
    return i < 0 ? undefined : { i, n: from[i]!.chose!.n };
  }
  /** Goes that step alone. What was done on the desk or on other charts since stays, and so do the steps back over it. */
  rechoose(id: Id, way: Way): void {
    const back = way === 'back',
      [from, to] = back ? [this.past, this.later] : [this.later, this.past],
      i = this.chose(id, way)?.i;
    if (i === undefined) return;
    if (i === from.length - 1) return this.step1(from, to);
    const [step] = from.splice(i, 1) as [Step],
      { all, width } = step.chose!,
      on = step.desks.on,
      put = (d: Desks): Desks => ({
        ...d,
        all: d.all.map((s) => {
          const desk = s.id === on && s.at[width];
          if (!desk) return s;
          const boxes = { ...desk.boxes };
          for (const c of all) {
            const b = boxes[c.id],
              chosen = b?.kind === 'chart' && (back ? turned(b.chosen, c.is, c.was) : turned(b.chosen, c.was, c.is));
            if (b && chosen) boxes[c.id] = { ...b, chosen };
          }
          return { ...s, at: { ...s.at, [width]: { ...desk, boxes } } };
        }),
      });
    for (const later of from.slice(i)) later.desks = put(later.desks);
    to.push({ desks: this.now.desks, why: step.why, at: Date.now(), stood: this.now.desk.boxes, chose: { ...step.chose!, n: nth() } });
    this.set({ desks: this.keep(put(this.now.desks)), said: null, turned: null });
  }

  open(id: string): void {
    if (this.now.desks.on === id) {
      if (this.now.full) this.set({ full: null });
      return;
    }
    const desks = { ...this.now.desks, on: id };
    // The tab they pressed there is behind them; the charts of that desk keep their times when they come back to it.
    if (this.came) this.came = { ...this.came, box: null };
    this.gotUp();
    this.set({ desks: this.keep(desks, false), full: null, turned: null, said: null });
  }
  /** A layout that was copied into what is kept while this desk was put away: it stands in the list and in front. What is here stays as it is. */
  brings(id: string): void {
    this.rooms.at = 'look';
    this.kept?.look?.();
    this.rooms.at = null;
    const { desks } = this.now,
      there = this.reads(val(this.kept?.read() ?? { is: 'loading' }), this.now.area.w).desks,
      one = there.all.find((x) => x.id === id);
    if (!one) return;
    if (!desks.all.some((x) => x.id === id))
      this.now = { ...this.now, desks: { ...desks, all: [...desks.all, one], links: { ...there.links, ...desks.links } } };
    this.open(id);
  }
  /** One press on a position: its market in front, its chart in sight, candles that show the whole trade. Nothing of it is a step to undo. */
  turn(to: MarketId, from: MarketId, step: string | null): void {
    const { desks, desk, width, turned } = this.now,
      boxes: Record<Id, Box> = { ...desk.boxes },
      all = groups(desk.tree),
      // A small chart that only happens to show it moves on to another market as soon as this one is in front.
      sees = (b: Box | undefined): boolean => b?.kind === 'chart' && (b.link === 1 || (b.market === to && b.kept === undefined));
    let tree = desk.tree,
      id = all.map((g) => g.on).find((x) => sees(boxes[x])) ?? ids(tree).find((x) => sees(boxes[x]));
    const know = this.know,
      rects = stand(tree, this.rect, know).groups;
    if (!id) {
      // No chart follows the order here: the largest one does for now.
      id = all
        .filter((g) => boxes[g.on]?.kind === 'chart')
        .sort((a, b) => {
          const x = rects.get(a.g)!,
            y = rects.get(b.g)!;
          return y.w * y.h - x.w * x.h;
        })[0]?.on;
      if (id) boxes[id] = { ...boxes[id]!, link: 1, market: null };
    }
    if (id && step) boxes[id] = { ...boxes[id]!, chosen: { ...(boxes[id]!.chosen as object | undefined), step } };
    if (id) tree = show(tree, id);
    const next = save(desks, width, { tree, boxes });
    this.set({ desks: next, full: null, turned: turned ? { ...turned, to } : { to, from, desks } });
  }
  /** Exactly what stood there. Gives back the market that was in front. */
  back1(): MarketId | null {
    const t = this.now.turned;
    if (!t) return null;
    this.set({ desks: this.keep(t.desks, false), turned: null });
    return t.from;
  }
  back(id: string): void {
    this.commit(bringBack(this.now.desks, id), 'Desk back');
  }

  // ---- one box
  move(what: readonly Id[], spot: Spot): boolean {
    return this.edit('Moved', (d, r) => {
      const tree = move(d.tree, what, spot, r, this.know);
      return tree && { ...d, tree };
    });
  }
  even(path: string, i: number): void {
    this.edit('Even', (d, r) => ({ ...d, tree: even(d.tree, path, i, r, this.know) }));
  }
  show(id: Id): void {
    const d = this.now.desk,
      tree = show(d.tree, id);
    if (tree === d.tree) return;
    // Which tab is open is kept but is no step to undo.
    const desks = this.now.setUp.at[this.now.width] ? save(this.now.desks, this.now.width, { ...d, tree }) : null;
    if (desks) {
      this.set({ desks: this.now.turned ? desks : this.keep(desks, false) });
    } else this.commit(save(this.now.desks, this.now.width, { ...d, tree }), 'Tab', { key: 'tab' });
  }
  fill(id: Id | null): void {
    this.set({ full: id && this.now.full !== id ? id : null });
  }
  close(what: readonly Id[], name: string): void {
    const gone = this.edit(
      `${name} closed`,
      (d) => {
        const tree = without(d.tree, what, this.know);
        if (!tree) return null;
        return { tree, boxes: Object.fromEntries(Object.entries(d.boxes).filter(([id]) => !what.includes(id))) };
      },
      { say: true },
    );
    if (!gone) this.tell('Keep at least one panel open.');
  }
  /** A new box in the place that suits it, or where `spot` says. */
  add(kind: string, more: Partial<Box> = {}, spot?: Spot, near?: Id): Id | null {
    let made: Id | null = null;
    const place = (d: Desk, r: Rect): Desk | null => {
      const id = freeId([...Object.keys(d.boxes), ...Object.keys(this.now.away)], kind),
        box: Box = {
          kind,
          link: 1,
          market: null,
          chosen: undefined,
          ...(kind === 'chart' && more.link === undefined ? { link: 0 as Link } : {}),
          ...more,
        };
      // One more chart shows the next market nobody sees yet (`filled`). A second one of a chart shows the same.
      if (this.lent && box.link === 0 && box.market) this.picks(this.now.setUp.id).set(id, box.market);
      const boxes = { ...d.boxes, [id]: box.market ? { ...itsOwn(box), hand: true as const } : box },
        know = knows(boxes, this.kinds);
      const tree = spot ? add(d.tree, id, spot, r, know) : suited(d, id, kind, r, know, near);
      if (!tree) return null;
      made = id;
      return { tree, boxes };
    };
    // Whoever put it there themselves sees what it was, and the way back beside it.
    this.edit(`${(KINDS as Partial<Record<string, { name: string }>>)[kind]?.name ?? 'Box'} added`, place, { say: !!spot });
    if (!made) this.tell('Close a panel to make room.');
    return made;
  }
  /**
   * How many charts. Asked again, it begins from the desk before the first time: from sixteen back to one, everything stands where it was,
   * also after a reload. Only when somebody moved, added or closed something around the charts since, that stays.
   */
  count(n: number, fresh: (i: number) => Box): void {
    const { desk: d, desks, width, setUp } = this.now,
      { w, h } = this.rect,
      // A ready desk nobody touched at this width can stand here with the number of charts from another one (`deskAt`).
      kept = setUp.at[width]
        ? setUp.before?.[width]
        : setUp.made
          ? { desk: ready(setUp.made, w, h, this.kinds), around: around(d), came: true as const }
          : undefined,
      from = kept?.around === around(setUp.at[width] ?? d) ? kept.desk : d,
      have = charts(d).map((id) => d.boxes[id]!),
      why = n === 1 ? '1 chart' : `${n} charts`;
    const boxes = Object.fromEntries(Object.entries(from.boxes).map(([id, b]) => [id, d.boxes[id] ?? b]));
    if (this.now.full) this.set({ full: null });
    // Back at the number it began with, it is that desk itself.
    if (from !== d && charts(from).length === n) {
      if (have.length === n) return;
      this.commit(
        (kept?.came && this.untouched(n, { tree: from.tree, boxes })) ||
          remember(save(desks, width, this.after({ tree: from.tree, boxes })), width, null),
        why,
      );
      return;
    }
    const out = this.after(withCharts({ tree: from.tree, boxes }, n, w, h, this.kinds, (i) => have[i] ?? fresh(i - have.length)));
    this.commit(
      remember(save(desks, width, out), width, { desk: from, around: around(out), ...(from !== d && kept?.came ? { came: true } : {}) }),
      why,
    );
  }
  /** Whoever only tried a number on a desk that stood as it came changed nothing: if it is `now` again, it goes on standing as it comes. */
  private untouched(n: number, now: Desk): Desks | null {
    const { desks, width, setUp } = this.now,
      { w, h } = this.rect,
      back = asItCame(desks, setUp.id, width),
      as = setUp.made && deskAt(desksOn(back), w, h, this.kinds),
      boxes = (d: Desk): string =>
        JSON.stringify(
          Object.entries(asKept(d).boxes)
            .map(([id, b]) => [id, itsOwn(b)])
            .sort(),
        );
    return as && charts(as).length === n && around(as) === around(now) && boxes(as) === boxes(now) ? back : null;
  }
  become(id: Id, kind: string): void {
    this.edit('Changed', (d, r) => {
      const was = d.boxes[id];
      if (!was || was.kind === kind) return null;
      const // A list has no market of its own: alone, a press on a name in it would do nothing. It begins with the order, like every new one.
        alone = was.link === 0 && !ofMarket(kind) && kind !== 'relative',
        boxes = { ...d.boxes, [id]: { ...itsOwn(was), kind, chosen: undefined, ...(alone ? { link: 1 as const, market: null } : {}) } },
        tree = settle(d.tree, r.w, r.h, knows(boxes, this.kinds));
      return { tree, boxes };
    });
  }
  setAway(id: Id, change: Partial<Box>, byHand = true): void {
    const k = id.slice(1),
      b = this.now.away[k];
    if (!b) return;
    this.set({ away: { ...this.now.away, [k]: { ...(change.market === undefined ? b : itsOwn(b)), ...change } } });
    tabs?.inside(this, k, change, byHand);
  }
  set1(id: Id, change: Partial<Box>, why: string, key?: string): void {
    if (id[0] === '@') {
      const was = boxOf(this.now, id);
      if (was && 'chosen' in change) this.onCharts.chosen(id, was, change.chosen);
      this.setAway(id, change);
    } else
      this.edit(
        why,
        (d) => (d.boxes[id] ? { ...d, boxes: { ...d.boxes, [id]: { ...d.boxes[id], ...change } } } : null),
        key ? { key } : {},
      );
  }
  /** The market of a box, and of everything linked to it. Not a step to undo. */
  market(id: Id, to: MarketId): void {
    const b = boxOf(this.now, id);
    if (!b || b.link === 1) return;
    if (b.link === 0 && id[0] === '@') {
      this.setAway(id, { market: to, hand: true }, false);
      return;
    }
    if (b.link === 0 && this.lent) {
      this.picks(this.now.setUp.id).set(id, to);
      this.set({});
      return;
    }
    const desks =
      b.link === 0
        ? save(this.now.desks, this.now.width, {
            ...this.now.desk,
            boxes: { ...this.now.desk.boxes, [id]: { ...itsOwn(b), market: to, hand: true } },
          })
        : { ...this.now.desks, links: { ...this.now.desks.links, [b.link]: to } };
    this.set({ desks: this.now.turned ? desks : this.keep(desks, false) });
  }
  /** The charts in sight that show a market of their own, from the first. */
  beside(): Id[] {
    const { tree, boxes } = this.now.desk;
    return groups(tree)
      .map((g) => g.on)
      .filter((id) => boxes[id]?.kind === 'chart' && boxes[id].link === 0);
  }
  /** Whether another box, here or in a window of its own, already goes with this group. `showing`: one that shows the group's market. */
  joined(link: Link, but: Id | null, showing = false): boolean {
    if (this.joinedHere(link, but, showing)) return true;
    // Group markets are shared across open desks. Only exclude the initiating panel in its own window.
    for (const other of this.rooms.desks) if (other !== this && other.joinedHere(link, null, showing)) return true;
    return false;
  }
  private joinedHere(link: Link, but: Id | null, showing: boolean): boolean {
    const { desk, away } = this.now,
      all = [...Object.entries(desk.boxes), ...Object.entries(away).map(([id, b]) => ['@' + id, b] as const)];
    return all.some(
      ([id, b]) => id !== but && b.link === link && (ofMarket(b.kind) || b.kind === 'relative' || (!showing && sends(b.kind))),
    );
  }
  link(id: Id, link: Link, shows: MarketId): void {
    const { desks, desk, width } = this.now,
      b = boxOf(this.now, id);
    if (!b || b.link === link) return;
    // A new group starts on the market of the box that opens it. A list shows none, so it never changes what a group stands on, here or on another desk.
    const starts = link > 1 && (!desks.links[link] || (!sends(b.kind) && !this.joined(link, id)));
    if (id[0] === '@') {
      this.setAway(id, { link, market: link === 0 ? shows : null });
      if (starts) {
        const now = this.now.desks,
          next = { ...now, links: { ...now.links, [link]: shows } };
        this.set({ desks: this.keep(next, false) });
      }
      return;
    }
    const own: Box = { ...itsOwn(b), link, market: link === 0 ? shows : null, ...(link === 0 ? { hand: true } : {}) },
      next = save(desks, width, this.after({ ...desk, boxes: { ...desk.boxes, [id]: own } }));
    if (this.lent && link === 0) this.picks(this.now.setUp.id).set(id, shows);
    this.commit(starts ? { ...next, links: { ...next.links, [link]: shows } } : next, 'Link');
  }
  // ---- by key
  step(id: Id, side: Side): Id | null {
    const g = groupOf(this.now.desk.tree, id),
      to = g && beside(stand(this.now.desk.tree, this.rect, this.know).groups, g.g, side);
    return to ? groups(this.now.desk.tree).find((x) => x.g === to)!.on : null;
  }
  /** The next tab beside this one. */
  tab(id: Id): Id | null {
    const g = groupOf(this.now.desk.tree, id);
    if (!g || g.tabs.length < 2) return null;
    const to = g.tabs[(g.tabs.indexOf(id) + 1) % g.tabs.length]!;
    this.show(to);
    return to;
  }
  /** Larger or smaller by key: the edge of the box that can still move. */
  stretch(id: Id, axis: 'w' | 'h', by: number): void {
    this.edit(
      'Size',
      (d, r) => {
        const g = groupOf(d.tree, id),
          tree = settle(d.tree, r.w, r.h, this.know),
          now = stand(tree, r, this.know),
          a = g && now.groups.get(g.g);
        if (!a) return null;
        const row = axis === 'w',
          end = row ? a.x + a.w : a.y + a.h,
          start = row ? a.x : a.y;
        const mine = now.edges.filter(
          (e) =>
            (e.dir === 'row') === row &&
            (row ? e.rect.y <= a.y && e.rect.y + e.rect.h >= a.y + a.h : e.rect.x <= a.x && e.rect.x + e.rect.w >= a.x + a.w),
        );
        for (const e of mine) {
          const from = row ? e.rect.x : e.rect.y,
            d2 = from === end ? by : from + 4 === start ? -by : 0;
          if (!d2 || (d2 > 0 ? e.on : e.back) < 1) continue;
          return { ...d, tree: pull(tree, e.path, e.i, d2, r, this.know) };
        }
        return null;
      },
      { key: `size:${id}:${axis}` },
    );
  }
  carry(id: Id, side: Side): boolean {
    const g = groupOf(this.now.desk.tree, id);
    if (!g) return false;
    const to = beside(stand(this.now.desk.tree, this.rect, this.know).groups, g.g, side);
    if (
      to &&
      this.edit('Moved', (d, r) => {
        const tree = swap(d.tree, g.g, to, r, this.know);
        return tree && { ...d, tree };
      })
    )
      return true;
    return this.move(g.tabs, to ? { by: to, side } : { desk: side });
  }
  // ---- a window of its own
  /** What is out, and where it belongs. What is kept always holds it there (`own-place.ts`). */
  readonly homes = new Map<Id, Out>();
  /** Out into its own window: its place closes behind it, and it comes home to exactly there, or between its old neighbours if they changed. */
  leave(id: Id): boolean {
    const { desk: d, setUp, width } = this.now,
      b = d.boxes[id],
      tree = b && !this.now.away[id] && without(d.tree, [id], this.know);
    if (!b || !tree) return false;
    const after = { tree, boxes: Object.fromEntries(Object.entries(d.boxes).filter(([k]) => k !== id)) },
      stood = tabs ? tabs.housed(this, setUp.id, width, d).tree : d.tree;
    const desk = asKept(d),
      home = { setUp: setUp.id, width, box: desk.boxes[id]!, stood, bare: tree, whose: this.others };
    this.homes.set(id, home);
    // In one go, so that the box is never nowhere: what stands in it goes on living.
    this.now = { ...this.now, away: { ...this.now.away, [id]: b } };
    this.commit(save(this.now.desks, width, after), 'Own window');
    if (b.kind === 'chart') this.past.at(-1)!.chartWindow = { id, home, desk };
    return true;
  }
  /** It left the desk that stands here now. */
  camefrom(id: Id): boolean {
    return this.homes.get(id)?.setUp === this.now.setUp.id;
  }
  home(id: Id): void {
    const b = this.now.away[id];
    if (!b) return;
    const { [id]: _gone, ...away } = this.now.away,
      { desk, desks } = this.now,
      h = this.homes.get(id);
    this.now = { ...this.now, away };
    let next: Desks | null = null;
    if (tabs) next = tabs.home(this, id, b);
    // It went out and came back before the part that knows its place was here.
    else if (h) {
      const d = this.camefrom(id) ? desk : desks.all.find((s) => s.id === h.setUp)?.at[h.width],
        boxes = { ...d?.boxes, [id]: b },
        tree = d && !d.boxes[id] && suited(d, id, b.kind, this.rect, knows(boxes, this.kinds));
      if (tree) next = { ...save({ ...desks, on: h.setUp }, h.width, { tree, boxes }), on: desks.on };
    }
    this.homes.delete(id);
    if (next) this.commit(next, 'Back from its window');
    else this.set({});
  }
}
/** Where a new box belongs when nobody says: beside its own kind, else beside the largest, else as a tab. */
export function suited(d: Desk, id: Id, kind: string, r: Rect, know: Know, near?: Id): ReturnType<typeof add> {
  const rects = stand(d.tree, r, know).groups,
    all = groups(d.tree).filter((g) => know(g.tabs[0]!).tall === undefined);
  const area = (g: { g: string }): number => {
      const x = rects.get(g.g)!;
      return x.w * x.h;
    },
    of =
      (k: string) =>
      (g: { tabs: readonly Id[] }): boolean =>
        g.tabs.some((t) => d.boxes[t]?.kind === k);
  const big = [...all].sort((a, b) => area(b) - area(a));
  if (know(id).tall !== undefined) {
    for (const g of big) {
      const t = add(d.tree, id, { by: g.g, side: 'above' }, r, know);
      if (t) return t;
    }
    return add(d.tree, id, { desk: 'above' }, r, know);
  }
  const near1 = near && all.find((g) => g.tabs.includes(near));
  const order = [
    ...(near1 ? [near1] : []),
    ...big.filter(of(kind)),
    ...(kind === 'chart' ? [] : big.filter(of(kind === 'trades' ? 'book' : kind === 'book' ? 'chart' : 'positions'))),
    ...big,
  ];
  const charts = kind === 'chart';
  for (const g of order.slice(0, 6)) {
    const x = rects.get(g.g)!,
      sides: Side[] = charts
        ? x.w > x.h * 1.25
          ? ['right', 'below']
          : ['below', 'right']
        : x.w > 900
          ? ['right', 'below']
          : ['below', 'right'];
    for (const side of sides) {
      const t = add(d.tree, id, { by: g.g, side }, r, know);
      // Never at the price of a chart nobody can read any more.
      if (!t) continue;
      const at = stand(t, r, know).groups;
      if (groups(t).every((q) => !q.tabs.some((x) => x === id || d.boxes[x]?.kind === 'chart') || at.get(q.g)!.h >= (charts ? 200 : 130)))
        return t;
    }
  }
  for (const g of order) {
    const t = add(d.tree, id, { onto: g.g }, r, know);
    if (t) return t;
  }
  return null;
}
export { first };
