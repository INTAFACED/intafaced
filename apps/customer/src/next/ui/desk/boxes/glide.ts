/**
 * The way of the boxes from one desk to the next. The desk already stands: every box has its new place and its new size from the first picture on and is
 * laid out and drawn once. What moves is its edge, which uncovers it, and nothing is ever stretched. All four sides of all boxes run on one clock,
 * so boxes that lie beside each other before and after never cover each other on the way. A box that would cross another one doesn't travel: it
 * stands at its new place at once, as one that is new.
 *
 * A press on the way reaches what the person sees: everything stands still under the finger until it lifts. In a box that acts on money no press counts
 * while the box is on its way, nor so shortly after it changed that it was meant for what stood there before. One that lies under the pointer stands at
 * its new place at once.
 */
import { boxOf, pointOf } from '../../../base/size.ts';
import { place } from './place.ts';
import type { Id, Rect } from './layout.ts';

/** So that no picture takes more than a fifth of the way, and the eye has nearly arrived after 150 ms. */
export const GLIDE = 220;
/** Nobody answers a new picture faster than this once it is seen: a press that comes earlier was meant for the desk before. */
export const MEANT = 250;
/** What goes is gone sooner than the others are there. */
const GOES = 110;
/** A page nobody sees never says that a picture has faded. Figures from before go by the clock then. */
const LATEST = 400;
/** Pictures that take longer than this are a stutter and no way: then this one change is too much for this machine and stands at once. */
const SLOW = 50;
/** `.box[data-lifted]`. */
const LIFTED = 0.42;
const EASE = 'cubic-bezier(.33,.3,.2,1)';
/** Where a press can lead to an order: what has just moved there takes none. */
const ACTS = new Set(['ticket', 'book', 'trades', 'positions', 'orders']);

interface One {
  el: HTMLElement;
  kind: string;
  /** Where it stands since the last desk, and null while it isn't shown. */
  at: Rect | null;
  /** Where it was seen when its place changed. Undefined: nothing changed. */
  was?: Rect | null;
  /** On its way: from where, and what moves it. The first one tells how far it is. */
  way: { from: Rect; runs: Animation[] } | null;
  /** When its new place was seen. Infinity: not yet. */
  since: number;
}
/** How a box that is new there comes: from below the others, as a tab in the place of another one, out of a hand, or because a hand lies on it. */
type Comes = 'new' | 'tab' | 'dropped' | 'touched';
const LOOKS: Record<Comes, readonly [from: number, zIndex: number, how: KeyframeAnimationOptions]> = {
  new: [0, 0, { duration: 160, delay: 60, fill: 'backwards' }],
  tab: [0, 0, { duration: 160 }],
  // Solid and over the others from the first picture on, as long as those are on their way.
  dropped: [1, 3, { duration: GLIDE }],
  touched: [1, 3, { duration: GLIDE }],
};
const same = (a: Rect, b: Rect): boolean => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
const between = (a: Rect, b: Rect, k: number): Rect => {
  const at = (p: number, q: number): number => p + (q - p) * k;
  return { x: at(a.x, b.x), y: at(a.y, b.y), w: at(a.w, b.w), h: at(a.h, b.h) };
};
/** Left of, right of, above, below. */
const apart = (a: Rect, b: Rect): boolean[] => [a.x + a.w <= b.x + 1, b.x + b.w <= a.x + 1, a.y + a.h <= b.y + 1, b.y + b.h <= a.y + 1];
/** Two boxes with one side between them, before and after, keep it all the way. */
export function crosses(a: readonly [Rect, Rect], b: readonly [Rect, Rect]): boolean {
  const before = apart(a[0], b[0]),
    after = apart(a[1], b[1]);
  return !before.some((x, i) => x && after[i]);
}
/**
 * The newest candle goes along with the right side of its chart. Not in a chart that loses much of its width: its candles would run far through the ones
 * from before. That one stands still at its new place, and what it gives away fades beside it.
 */
const slides = (was: Rect, now: Rect): boolean => was.w !== now.w && now.w > was.w * 0.75;
const standing = (el: HTMLElement): Rect => {
  const v = (s: string): number => parseFloat(s) || 0,
    { left, top, width, height } = el.style;
  return { x: v(left), y: v(top), w: v(width), h: v(height) };
};

/** A box lets a little of what is behind it through. While others are on their way that is the ground of the page at this place, and no other box. */
const behindOf = (at: Rect, ground: { y: number; h: number }): string => `var(--scene) 0 ${-ground.y - at.y}px / 100% ${ground.h}px`;

/** One sheet with all that stands on these, which lie on each other. */
function drawn(all: readonly HTMLCanvasElement[]): HTMLCanvasElement {
  const one = all[0]!.cloneNode() as HTMLCanvasElement,
    ink = one.getContext('2d');
  for (const sheet of all) if (sheet.width && sheet.height) ink?.drawImage(sheet, 0, 0);
  return one;
}
/** What a box shows at this moment, to look at. The box itself goes on somewhere else. */
function picture(box: HTMLElement): Element[] {
  const all = [...(box.firstElementChild?.children ?? [])],
    here = (of: readonly Element[], what: string): Element[] => of.flatMap((x) => [...x.querySelectorAll(what)]),
    copy = all.map((x) => x.cloneNode(true) as Element),
    fields = here(copy, 'input'),
    sheets = here(copy, 'canvas');
  here(all, 'input').forEach((x, i) => ((fields[i] as HTMLInputElement).value = (x as HTMLInputElement).value));
  here(all, 'canvas').forEach((x, i) => sheets[i]!.replaceWith(drawn([x as HTMLCanvasElement])));
  return copy;
}

export class Glide {
  private readonly boxes = new Map<Id, One>();
  /** What a hand has just let go of already lies where it landed. */
  dropped: readonly Id[] = [];
  /** What stood in a box that has just left the page. */
  private left: { at: Rect; all: Element[]; rolled: (readonly [Element, number])[] }[] = [];
  private readonly went = new Map<Element, Animation>();
  /** Counts the changes, so that nothing of an earlier one goes on. */
  private turn = 0;
  private waits = false;
  private held = false;
  private eats = false;
  /** Looks again in the next picture, for as long as any box takes no press. */
  private looks = 0;
  /** Where the pointer was last, and on what: also all around it, because a row may be drawn anew meanwhile. */
  private over: { x: number; y: number; on: EventTarget[] } | null = null;

  /** A box has its place, or none. Called for every box whose place changed, before `go`. */
  put(id: Id, el: HTMLElement, kind: string, rect: Rect | null): void {
    const old = this.boxes.get(id),
      one: One = old?.el === el ? old : { el, kind, at: null, way: null, since: -Infinity };
    one.kind = kind;
    if (one.was === undefined) one.was = one.at && this.seen(one);
    if (rect) place(el, rect);
    one.at = rect && standing(el);
    this.boxes.set(id, one);
  }
  /** The box is about to leave the page, and `host` holds what stands in it: that stays in sight for a moment. */
  drop(id: Id, el: HTMLElement, host: HTMLElement): void {
    const one = this.boxes.get(id);
    if (one?.el !== el) return;
    this.boxes.delete(id);
    if (one.at)
      this.left.push({
        at: this.seen(one),
        all: [...host.children],
        rolled: [...host.querySelectorAll('.scroll')].flatMap((x) => (x.scrollTop ? [[x, x.scrollTop] as const] : [])),
      });
  }
  /** What goes lies under all the others and fades. It is a picture: a press finds nothing on it. */
  private fade(root: Element, at: Rect, all: readonly Element[], opacity = 1): void {
    const was = root.ownerDocument.createElement('div'),
      inner = root.ownerDocument.createElement('div');
    was.className = 'went';
    // It would be named a second time beside the box itself: two charts of one market where there is one.
    was.ariaHidden = 'true';
    inner.className = 'boxHost';
    inner.inert = true;
    inner.append(...all);
    was.append(inner);
    place(was, at);
    root.append(was);
    const run = was.animate([{ opacity }, { opacity: 0 }], { duration: GOES, fill: 'forwards' }),
      late = (): void => {
        // On a page that is seen it waits for the others.
        if (this.waits && this.went.has(was) && !root.ownerDocument.hidden) root.ownerDocument.defaultView?.setTimeout(late, LATEST);
        else this.gone(was);
      };
    this.went.set(was, run);
    run.onfinish = () => this.gone(was);
    root.ownerDocument.defaultView?.setTimeout(late, LATEST);
  }
  private gone(was: Element): void {
    was.remove();
    this.went.delete(was);
  }
  /** Where the eye has it at this moment. A hand that pulls an edge writes the place itself. */
  private seen(one: One): Rect {
    const at = standing(one.el),
      k = one.way?.runs[0]?.effect?.getComputedTiming().progress;
    return one.way && k !== null && k !== undefined ? between(one.way.from, at, k) : at;
  }
  /** Every box has its place: off they go. `turned`: the window changed and not the desk, so nobody's press was meant for anything else. */
  go(root: Element, glides: boolean, turned = false): void {
    if (!this.left.length && ![...this.boxes.values()].some((b) => b.was !== undefined)) return;
    const dropped = this.dropped,
      win = root.ownerDocument.defaultView ?? window,
      stay: [Rect, Rect][] = [],
      go: [Id, One, Rect][] = [],
      comes: [One, Comes][] = [],
      changed: One[] = [],
      // Another tab of the same box: the press on it was meant for just that, and nothing else changes place.
      behind = [...this.boxes.values()].flatMap((b) => (b.was && !b.at ? [b.was] : []));
    this.dropped = [];
    for (const [id, b] of this.boxes) {
      // One that is on its way to a place that still holds goes on from where it is, on the same clock as the others.
      const was = b.was === undefined ? b.at && this.seen(b) : b.was,
        now = b.at;
      delete b.was;
      if (was && now && same(was, now)) {
        stay.push([now, now]);
        continue;
      }
      this.end(b);
      changed.push(b);
      if (!now) continue;
      const tab = !was && behind.some((r) => same(r, now));
      if (!turned && !tab) b.since = Infinity;
      if (was) go.push([id, b, was]);
      else comes.push([b, tab ? 'tab' : 'new']);
    }
    if (!turned) this.leave(root, changed);
    const turn = ++this.turn;
    // The first two pictures of a new desk are the heavy ones: everything finds its place, then the charts are drawn at their new size.
    win.requestAnimationFrame(() =>
      win.requestAnimationFrame(() => {
        if (turn !== this.turn) return;
        for (const b of this.boxes.values()) if (b.since === Infinity) b.since = win.performance.now();
        this.start(win);
      }),
    );
    if (!glides || turned || win.matchMedia('(prefers-reduced-motion:reduce)').matches) {
      this.finish();
      this.shows(win);
      return;
    }
    for (const { at, all, rolled } of this.left) {
      this.fade(root, at, all);
      for (const [x, top] of rolled) x.scrollTop = top;
    }
    this.left = [];
    const page = boxOf(root.closest('.summit') ?? root),
      ground = { y: boxOf(root).y - page.y, h: page.height };
    // The largest finds its way first, so that a chart glides and what is small gives way.
    go.sort(([, a], [, b]) => b.at!.w * b.at!.h - a.at!.w * a.at!.h);
    for (const [id, b, was] of go) {
      const way = [was, b.at!] as const;
      // What the hand put there, and what it may be about to press, stands at once and lies over the others.
      if (dropped.includes(id)) {
        // As faint as it was while the hand carried it.
        this.fade(root, was, picture(b.el), LIFTED);
        comes.push([b, 'dropped']);
      } else if (ACTS.has(b.kind) && b.el.matches(':hover')) comes.push([b, 'touched']);
      else if (stay.some((s) => crosses(s, way))) {
        this.fade(root, was, picture(b.el));
        comes.push([b, 'new']);
      } else {
        stay.push([was, b.at!]);
        this.glide(b, was, b.at!, ground);
      }
    }
    for (const [b, why] of comes) {
      const [opacity, zIndex, how] = LOOKS[why],
        solid = zIndex ? { background: behindOf(b.at!, ground) } : {},
        run = b.el.animate(
          [
            { opacity, zIndex, ...solid },
            { opacity: 1, zIndex, ...solid },
          ],
          how,
        );
      if (why !== 'tab') this.on(b, b.at!, [run]);
    }
    this.waits = true;
    for (const run of this.runs()) run.pause();
    this.shows(win);
  }
  private *runs(): Generator<Animation> {
    for (const b of this.boxes.values()) yield* b.way?.runs ?? [];
    yield* this.went.values();
  }
  /**
   * Everything is drawn, and only now do they set out: the heavy pictures would eat the way, on a wide screen all of it. When the machine can't keep up
   * even then, this one change stands at once.
   */
  private start(win: Window): void {
    if (!this.waits) return;
    const turn = this.turn;
    let last = 0;
    const watch = (now: number): void => {
      if (turn !== this.turn || ![...this.boxes.values()].some((b) => this.moves(b))) return;
      if (last && !this.held && now - last > SLOW) {
        this.finish();
        return;
      }
      last = this.held ? 0 : now;
      win.requestAnimationFrame(watch);
    };
    this.waits = false;
    if (!this.held) this.play();
    // The picture in which they set out is a heavy one still.
    win.requestAnimationFrame(() => win.requestAnimationFrame(watch));
  }
  /**
   * Each goes on from where it is, and its start is written down here. After `play()` it waits for the browser to name one, and for a run that a press
   * stopped before its first picture Chromium sometimes never does: then that box would hang half way and take no press again.
   */
  private play(): void {
    for (const run of this.runs())
      if (run.playState === 'paused') run.startTime = Number(run.timeline?.currentTime ?? 0) - Number(run.currentTime ?? 0);
  }
  private glide(b: One, was: Rect, now: Rect, ground: { y: number; h: number }): void {
    const how = { duration: GLIDE, easing: EASE },
      // Less than nothing cut away: the box is smaller than what is seen of it, and stands in it whole.
      cut = `inset(0 ${now.w - was.w}px ${now.h - was.h}px 0 round var(--corner))`,
      background = behindOf(now, ground),
      runs = [
        b.el.animate(
          [
            { transform: `translate(${was.x - now.x}px, ${was.y - now.y}px)`, clipPath: cut, background, zIndex: 1 },
            { transform: 'translate(0, 0)', clipPath: 'inset(0 0 0 0 round var(--corner))', background, zIndex: 1 },
          ],
          how,
        ),
      ];
    if (b.kind === 'chart') this.sheets(b.el, was, now, runs, how);
    this.on(b, was, runs, !slides(was, now) ? '' : was.w > now.w ? 'narrower' : 'wider');
  }
  /** The newest candle and the prices hang on the right side of a chart, and stay there. */
  private sheets(box: HTMLElement, was: Rect, now: Rect, runs: Animation[], how: KeyframeAnimationOptions): void {
    const all = [...box.querySelectorAll<HTMLCanvasElement>('.plot > canvas')],
      plot = all[0]?.parentElement;
    if (!plot) return;
    // What a chart gives away doesn't go black: its last picture fades there, as a box does that leaves.
    if (was.w * was.h > now.w * now.h * 1.1 && all[0]!.width) {
      const last = drawn(all);
      last.style.cssText = `position:absolute;left:${plot.offsetLeft}px;top:${plot.offsetTop}px;width:${all[0]!.style.width};height:${all[0]!.style.height}`;
      this.fade(box.parentElement!, was, [last]);
    }
    if (!slides(was, now)) return;
    // They hang on their right side meanwhile (`boxes.css`), because in the first picture they are still as wide as before.
    for (const sheet of all)
      runs.push(sheet.animate([{ transform: `translateX(${was.w - now.w}px)` }, { transform: 'translateX(0)' }], how));
  }
  /** A box that went away from under the pointer is told so. The browser doesn't always, and then its small card stays behind, over somebody else. */
  private leave(root: Element, changed: readonly One[]): void {
    const over = this.over,
      on = over?.on.find((x) => (x as Partial<Node>).isConnected) as Element | undefined,
      b = on && changed.find((x) => x.el.contains(on));
    if (!over || !on || !b) return;
    const { x, y } = over,
      at = boxOf(b.el);
    if (b.at && x >= at.x && x < at.x + at.width && y >= at.y && y < at.y + at.height) return;
    this.over = null;
    on.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: root }));
  }
  /** While it is on its way no small card hangs on it: that speaks of what lay under the pointer before. */
  private on(b: One, from: Rect, runs: Animation[], how = ''): void {
    b.way = { from, runs };
    b.el.dataset['way'] = how;
    runs[0]!.onfinish = () => delete b.el.dataset['way'];
  }
  private end(b: One): void {
    for (const run of b.way?.runs ?? []) run.cancel();
    b.way = null;
    delete b.el.dataset['way'];
  }
  /** Everything stands where it belongs, at once: a hand takes over. */
  finish(): void {
    for (const b of this.boxes.values()) this.end(b);
    for (const was of this.went.keys()) this.gone(was);
    this.left = [];
    this.held = this.waits = false;
  }
  private moves(b: One): boolean {
    return !!b.way?.runs.some((r) => r.playState === 'running' || r.playState === 'paused');
  }
  /** A press of this moment was meant for what stood there before. */
  private guards(b: One, at: number): boolean {
    return ACTS.has(b.kind) && (this.moves(b) || at < b.since + MEANT);
  }
  /** Nobody presses in vain without seeing it: for exactly as long as a box takes none it says so, and nothing in it answers the pointer (`boxes.css`). */
  private shows(win: Window): void {
    const now = win.performance.now();
    let any = false;
    for (const b of this.boxes.values()) {
      const none = !!b.at && this.guards(b, now);
      b.el.toggleAttribute('data-waits', none);
      any ||= none;
    }
    if (any && !this.looks)
      this.looks = win.requestAnimationFrame(() => {
        this.looks = 0;
        this.shows(win);
      });
  }
  /** Listens for presses before anybody else does. Gives back what stops it. */
  listen(win: Window): () => void {
    const stop = (e: Event): void => {
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const move = (e: PointerEvent): void => void (this.over = { ...pointOf(e), on: e.composedPath() });
    const down = (e: PointerEvent): void => {
      this.eats = false;
      const id = (e.target as Element | null)?.closest?.<HTMLElement>('[data-box]')?.dataset['box'],
        b = id === undefined ? undefined : this.boxes.get(id);
      if (!b || !b.el.contains(e.target as Node)) return;
      if (this.guards(b, e.timeStamp)) {
        this.eats = true;
        stop(e);
        return;
      }
      if (e.button) return;
      for (const one of this.boxes.values())
        for (const run of one.way?.runs ?? [])
          if (run.playState === 'running') {
            // Said twice, because a browser lets one more picture pass before it pauses.
            const { currentTime } = run;
            run.pause();
            run.currentTime = currentTime;
            this.held = true;
          } else if (run.playState === 'paused') this.held = true;
    };
    const up = (): void => {
      if (!this.held) return;
      this.held = false;
      // The click of this press comes first.
      win.requestAnimationFrame(() => this.held || this.play());
    };
    // A key presses too, and says that no finger did.
    const rest = (e: MouseEvent): void => {
      if (!this.eats || !e.detail) return;
      stop(e);
      // With it that press is over. Another finger may still be down.
      if (e.type === 'click') this.eats = false;
    };
    const after = ['mousedown', 'mouseup', 'click', 'dblclick'] as const;
    win.addEventListener('pointermove', move, { capture: true, passive: true });
    win.addEventListener('pointerdown', down, true);
    win.addEventListener('pointerup', up, true);
    win.addEventListener('pointercancel', up, true);
    // A finger that lifts in another window is never heard of.
    win.addEventListener('blur', up);
    for (const type of after) win.addEventListener(type, rest, true);
    return () => {
      win.removeEventListener('pointermove', move, true);
      win.removeEventListener('pointerdown', down, true);
      win.removeEventListener('pointerup', up, true);
      win.removeEventListener('pointercancel', up, true);
      win.removeEventListener('blur', up);
      for (const type of after) win.removeEventListener(type, rest, true);
      win.cancelAnimationFrame(this.looks);
      this.looks = 0;
      for (const b of this.boxes.values()) b.el.removeAttribute('data-waits');
      this.finish();
    };
  }
}
