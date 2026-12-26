/**
 * The desk, standing a moment longer over Home. The app keeps it in the page when somebody leaves, only hidden (`front.tsx`), so what is folded away is the
 * desk itself with everything on it, and no picture of it. A desk that is taken out of the page, as that of a replay, is put back on top for as long.
 * It hears nothing any more: no press, no key, no price.
 */
import type { Place } from './load';

const HIDDEN = '[style*="display: none"]';
/** Set while it stands there, for the styles (`ui/desk/desk.css`). */
const LEAVING = 'leaving';
const sizeNow = (): number => Number(document.documentElement.style.zoom) || 1;

export interface Stays {
  /** Only these places of it are left, in dots of the screen; `k`: the dots of one point. `hole`: never there, because what stands behind it is already right. */
  leave(places: readonly Place[], k: number, hole: Place | null): void;
  end(): void;
}
/** What is left of a place without the hole. */
function around(a: Place, hole: Place | null): Place[] {
  if (!hole) return [a];
  const x = Math.max(a.x, hole.x),
    y = Math.max(a.y, hole.y),
    X = Math.min(a.x + a.w, hole.x + hole.w),
    Y = Math.min(a.y + a.h, hole.y + hole.h);
  if (X <= x || Y <= y) return [a];
  return [
    { x: a.x, y: a.y, w: a.w, h: y - a.y },
    { x: a.x, y: Y, w: a.w, h: a.y + a.h - Y },
    { x: a.x, y, w: x - a.x, h: Y - y },
    { x: X, y, w: a.x + a.w - X, h: Y - y },
  ].filter((r) => r.w > 0 && r.h > 0);
}
/** What the desk was drawn with. */
const DRAWN = ['--px', '--one'] as const;
/** Call it while the desk still stands, and what it gives back right after Home took its place: null when the desk isn't in the page any more. */
export function willStay(): () => Stays | null {
  const desk = [...document.querySelectorAll<HTMLElement>('.summit')].find((el) => el.getClientRects().length);
  if (!desk) return () => null;
  const size = sizeNow(),
    { style } = desk,
    drawn = DRAWN.map((name) => [name, style.getPropertyValue(name)] as const),
    before = new Set(desk.querySelectorAll(HIDDEN)),
    rolled = [...desk.querySelectorAll('.scroll')].filter((el) => el.scrollTop).map((el) => [el, el.scrollTop] as const);
  return () => {
    if (!desk.isConnected) {
      let all: HTMLElement = desk;
      while (all.parentElement) all = all.parentElement;
      document.body.append(all);
      for (const [el, top] of rolled) el.scrollTop = top;
      return clipped(all, size, () => all.remove());
    }
    if (style.display !== 'none') return null;
    const hid = new Set<HTMLElement>(),
      after = new Map<string, string>();
    // Leaving hid the desk and each of its boxes. Whatever was hidden before, such as a tab behind another one, stays hidden. The app goes on working on what
    // it has hidden: it hides it once more, and counts with the size of Home. That is kept for the end.
    const stand = (): void => {
      for (const el of [desk, ...desk.querySelectorAll<HTMLElement>(HIDDEN)])
        if (el.style.display === 'none' && !before.has(el)) {
          hid.add(el);
          el.style.removeProperty('display');
        }
      for (const [name, was] of drawn) {
        const now = style.getPropertyValue(name);
        if (now === was) continue;
        after.set(name, now);
        style.setProperty(name, was);
      }
    };
    stand();
    // It hears of a change before the next picture is drawn.
    const watch = new MutationObserver(() => {
      stand();
      watch.takeRecords();
    });
    watch.observe(desk, { attributes: true, attributeFilter: ['style'], subtree: true });
    // Home is drawn at a size of its own. The desk keeps the one it had, so that not a line of it moves.
    style.zoom = String(size / sizeNow());
    style.setProperty('--vw', `calc(1vw / ${size})`);
    style.setProperty('--vh', `calc(1vh / ${size})`);
    return clipped(desk, size, () => {
      watch.disconnect();
      for (const name of ['zoom', '--vw', '--vh']) style.removeProperty(name);
      for (const [name, now] of after) style.setProperty(name, now);
      for (const el of hid) el.style.setProperty('display', 'none', 'important');
    });
  };
}
/** `size`: how large the page was drawn when its places were measured. */
function clipped(el: HTMLElement, size: number, end: () => void): Stays {
  el.classList.add(LEAVING);
  el.inert = true;
  return {
    leave(places, k, hole) {
      const at = (v: number): number => Math.round((v / k / size) * 1000) / 1000;
      const d = places
        .flatMap((one) => around(one, hole))
        .map((r) => `M${at(r.x)} ${at(r.y)}H${at(r.x + r.w)}V${at(r.y + r.h)}H${at(r.x)}Z`)
        .join('');
      el.style.clipPath = `path("${d || 'M0 0Z'}")`;
    },
    end() {
      el.style.removeProperty('clip-path');
      el.classList.remove(LEAVING);
      el.inert = false;
      end();
    },
  };
}
