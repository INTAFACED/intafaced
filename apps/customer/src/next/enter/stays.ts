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
  /** Only these places of it are left, in dots of the screen; `k`: the dots of one point. */
  leave(places: readonly Place[], k: number): void;
  end(): void;
}
/** What the desk was drawn with. */
const DRAWN = ['--px', '--one'] as const;
const OVER = { zIndex: '99', pointerEvents: 'none' } as const;
const outermost = (desk: HTMLElement): HTMLElement | null => {
  let hid: HTMLElement | null = null;
  for (let el: HTMLElement | null = desk; el; el = el.parentElement) if (el.style.display === 'none') hid = el;
  return hid;
};
const putBack = (all: readonly MutationRecord[]): void => {
  for (const { target, removedNodes, nextSibling } of [...all].reverse())
    for (const node of removedNodes) target.insertBefore(node, nextSibling?.parentNode === target ? nextSibling : null);
};
/**
 * Call it while the desk still stands, and what it gives back right after Home took its place: null when the desk isn't in the page any more. `at once`: Home
 * is only just taking it (`Settled`). A desk that is merely hidden then stands again before anything asks where it is, so the browser never lays it out anew.
 */
export function willStay(): (when?: 'at once') => Stays | null {
  const desk = [...document.querySelectorAll<HTMLElement>('.summit')].find((el) => el.getClientRects().length);
  if (!desk) return () => null;
  const size = sizeNow(),
    { style } = desk,
    drawn = DRAWN.map((name) => [name, style.getPropertyValue(name)] as const),
    before = new Set(document.querySelectorAll(HIDDEN)),
    rolled = [...desk.querySelectorAll('.scroll')].filter((el) => el.scrollTop).map((el) => [el, el.scrollTop] as const),
    // Whoever takes a desk out of the page empties its boxes too. What they took is put back in its place.
    refill = new MutationObserver((all) => {
      putBack(all);
      refill.takeRecords();
    });
  refill.observe(desk, { childList: true, subtree: true });
  return (when) => {
    if (when && !(desk.isConnected && outermost(desk))) return null;
    if (!desk.isConnected) {
      let all: HTMLElement = desk;
      while (all.parentElement) all = all.parentElement;
      putBack(refill.takeRecords());
      document.body.append(all);
      refill.takeRecords();
      for (const [el, top] of rolled) el.scrollTop = top;
      return clipped(all, size, () => {
        refill.disconnect();
        all.remove();
      });
    }
    refill.disconnect();
    // What the app hid is the desk itself, or a frame that it lies in (`ui/desk/recorded/Times.tsx`).
    const root = outermost(desk);
    if (!root || before.has(root)) return null;
    const hid = new Set<HTMLElement>(),
      after = new Map<string, string>();
    // Leaving hid the desk and each of its boxes. Whatever was hidden before, such as a tab behind another one, stays hidden. The app goes on working on what
    // it has hidden: it hides it once more, and counts with the size of Home. That is kept for the end.
    const stand = (): void => {
      for (const el of [root, ...root.querySelectorAll<HTMLElement>(HIDDEN)])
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
    watch.observe(root, { attributes: true, attributeFilter: ['style'], subtree: true });
    // Home is drawn at a size of its own. The desk keeps the one it had, so that not a line of it moves.
    style.zoom = String(size / sizeNow());
    style.setProperty('--vw', `calc(1vw / ${size})`);
    style.setProperty('--vh', `calc(1vh / ${size})`);
    // A frame of its own depth comes up with it.
    if (root !== desk) Object.assign(root.style, OVER);
    return clipped(desk, size, () => {
      watch.disconnect();
      for (const name of ['zoom', '--vw', '--vh']) style.removeProperty(name);
      if (root !== desk) for (const name of ['z-index', 'pointer-events']) root.style.removeProperty(name);
      for (const [name, now] of after) style.setProperty(name, now);
      for (const el of hid) el.style.setProperty('display', 'none', 'important');
    });
  };
}
/** `size`: how large the page was drawn when its places were measured. */
function clipped(el: HTMLElement, size: number, end: () => void): Stays {
  el.classList.add(LEAVING);
  el.inert = true;
  // Whoever reads the page by its names finds Home's buttons alone: both rooms have a "Close all".
  el.setAttribute('aria-hidden', 'true');
  return {
    leave(places, k) {
      const at = (v: number): number => Math.round((v / k / size) * 1000) / 1000;
      const d = places.map((r) => `M${at(r.x)} ${at(r.y)}H${at(r.x + r.w)}V${at(r.y + r.h)}H${at(r.x)}Z`).join('');
      el.style.clipPath = `path("${d || 'M0 0Z'}")`;
    },
    end() {
      el.style.removeProperty('clip-path');
      el.classList.remove(LEAVING);
      el.inert = false;
      el.removeAttribute('aria-hidden');
      end();
    },
  };
}
