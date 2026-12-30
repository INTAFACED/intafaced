/**
 * The desk, standing a moment longer over Home. The app keeps it in the page when somebody leaves, only hidden (`front.tsx`), so what is folded away is the
 * desk itself with everything on it, and no picture of it. A desk that is taken out of the page, as that of a replay, is put back on top for as long.
 * It hears nothing any more: no press, no key, no price.
 */
import { pageZoom } from '../base/page-zoom';
import { dropSize, keepSize, restHidden, RESTING, seen } from '../base/rest';
import type { Place } from './load';

/** What an app hides of it as it leaves: the desk, whatever it lies in, and what each box holds. Asked of every style on the page it takes ten times as long. */
const hiddenOn = (desk: HTMLElement): HTMLElement[] => {
  const all = [...desk.querySelectorAll<HTMLElement>('.boxHost > *')];
  for (let el: HTMLElement | null = desk; el; el = el.parentElement) all.push(el);
  return all.filter((el) => el.style.display === 'none');
};
/** Set while it stands there, for the styles (`ui/desk/desk.css`). `ANEW`: the browser had let go of it, so what comes in on it would come in once more. */
const LEAVING = 'leaving',
  ANEW = 'anew';
/**
 * Who presses or types never means a desk that is going. It isn't `inert`: that word, like every other one that all of it inherits, makes the browser work
 * out the look of its 1,400 parts anew in the middle of the press. The canvas over it takes what is pressed, `desk-way.ts` stops what comes through, and it
 * keeps no focus.
 */
const letGo = (e: FocusEvent): void => (e.target as HTMLElement).blur?.();

export interface Stays {
  /** Only these places of it are left, in dots of the screen; `k`: the dots of one point. */
  leave(places: readonly Place[], k: number): void;
  end(): void;
}
/** What the desk was drawn with. */
const DRAWN = ['--px', '--one'] as const;
/** What the app hid of it: the desk itself, or the frame it lies in. */
export const outermost = (desk: HTMLElement): HTMLElement | null => {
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
  const desk = [...document.querySelectorAll<HTMLElement>('.summit')].find(seen);
  if (!desk) return () => null;
  const size = pageZoom(),
    { style } = desk,
    drawn = DRAWN.map((name) => [name, style.getPropertyValue(name)] as const),
    before = new Set(hiddenOn(desk)),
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
      return clipped(all, size, true, () => {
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
      for (const el of hiddenOn(desk))
        if (!before.has(el)) {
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
    keepSize(desk, size);
    // A frame of its own depth comes up with it.
    if (root !== desk) root.style.zIndex = '99';
    return clipped(desk, size, when !== 'at once', () => {
      watch.disconnect();
      if (root !== desk) root.style.removeProperty('z-index');
      for (const [name, now] of after) style.setProperty(name, now);
      for (const el of hid) el.style.setProperty('display', 'none', 'important');
      restHidden();
      if (!desk.matches(RESTING)) dropSize(desk);
    });
  };
}
/** `size`: how large the page was drawn when its places were measured. */
function clipped(el: HTMLElement, size: number, anew: boolean, end: () => void): Stays {
  el.classList.add(LEAVING);
  el.classList.toggle(ANEW, anew);
  el.addEventListener('focusin', letGo);
  if (el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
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
      el.classList.remove(LEAVING, ANEW);
      el.removeEventListener('focusin', letGo);
      el.removeAttribute('aria-hidden');
      end();
    },
  };
}
