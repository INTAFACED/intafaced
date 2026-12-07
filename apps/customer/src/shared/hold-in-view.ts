/** How long a hold lasts at most: long enough for a room's panels to finish loading after a tap. */
const HOLD_MS = 6000;

const PERSON_INPUT = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
let release: (() => void) | null = null;

/** The element's place on the page, unchanged while the page scrolls and changed when anything above it grows or shrinks. */
function placeOf(el: Element): number {
  const page = document.scrollingElement ?? document.documentElement;
  return el.getBoundingClientRect().top + page.scrollTop;
}

/**
 * Scrolls `el` to the top of the view and keeps it there while what is above it loads: a smooth scroll aims once, at
 * where the element was when it started, and a chart or panel that finishes loading after that pushes the element far
 * below the screen. Each frame, while the element's place on the page moves, it is scrolled to again. The hold
 * ends when the person scrolls, taps or types, after `HOLD_MS`, or when another hold starts. Knows no screen.
 */
export function holdInView(el: Element, { behavior = 'smooth' }: { behavior?: ScrollBehavior } = {}): () => void {
  release?.();
  el.scrollIntoView?.({ block: 'start', behavior });
  if (typeof requestAnimationFrame === 'undefined') return () => {};
  let place = placeOf(el);
  let frame = 0;
  const started = performance.now();
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const kind of PERSON_INPUT) window.removeEventListener(kind, stop, true);
    if (release === stop) release = null;
  };
  const watch = () => {
    if (!el.isConnected || performance.now() - started >= HOLD_MS) return stop();
    const now = placeOf(el);
    if (Math.abs(now - place) >= 1) {
      place = now;
      el.scrollIntoView?.({ block: 'start', behavior });
    }
    frame = requestAnimationFrame(watch);
  };
  for (const kind of PERSON_INPUT) window.addEventListener(kind, stop, { capture: true, passive: true });
  frame = requestAnimationFrame(watch);
  release = stop;
  return stop;
}
