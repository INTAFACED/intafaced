const HOLD_MS = 6000;

const PERSON_INPUT = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
let release: (() => void) | null = null;

function placeOf(el: Element): number {
  const page = document.scrollingElement ?? document.documentElement;
  return el.getBoundingClientRect().top + page.scrollTop;
}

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
