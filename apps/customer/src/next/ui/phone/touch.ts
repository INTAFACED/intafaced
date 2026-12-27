/**
 * What a finger on the glass is told at once. A press lights up in the first picture, before the browser knows whether it will be a press or a
 * scroll, and goes out the moment it is a scroll. What was pressed last is remembered, so that a coin can rise out of its own line.
 */
/**
 * An iPhone goes back by itself when the page is pushed aside from its left edge, in every browser, and shows the page it goes back to under the
 * finger. A page can't switch that off, so there nothing of ours moves with that finger: the step back arrives as `popstate`.
 */
export const SWIPES = typeof CSS !== 'undefined' && CSS.supports('-webkit-touch-callout', 'none');

/** So far from the left edge, in px, a finger may mean the way back. */
export const EDGE = 24;

/** The line a coin was opened from: the round face and the name on it, as they stood. */
export interface From {
  el: HTMLElement;
  face: HTMLElement;
  name: HTMLElement;
}

let last: HTMLElement | null = null;
/** The line that was pressed last, when it has a face and a name. A touch anywhere else forgets it. */
export function pressed(): From | null {
  const el = last?.isConnected ? last : null,
    face = el?.querySelector<HTMLElement>('.face') ?? null,
    name = el?.querySelector<HTMLElement>('.ln b,.t-top b,.fn b,.name') ?? null;
  return el && face && name && face.querySelector('.coin') ? { el, face, name } : null;
}
/** What the finger that just left had lit, and for as long as its click is heard, what that click presses. */
let left: HTMLElement | null = null,
  tapped: HTMLElement | null = null;
/** Whether this runs in the click of a finger. A mouse, a key, a screen reader and what opens by itself light nothing. */
export const byFinger = (): boolean => tapped !== null;
/** Lights what this finger pressed until the returned is called: the page it opens takes longer to draw than one picture. */
export function staysLit(): () => void {
  const el = tapped;
  if (el) el.dataset['down'] = '';
  return () => {
    if (el) delete el.dataset['down'];
  };
}
/** Lights what is pressed inside `root`. */
export function light(root: HTMLElement): () => void {
  let on: HTMLElement | null = null,
    x = 0,
    y = 0;
  const off = (): void => {
    if (on) delete on.dataset['down'];
    on = null;
  };
  const down = (e: PointerEvent): void => {
    off();
    left = null;
    const b = (e.target as Element | null)?.closest<HTMLElement>('button,[role=button]') ?? null;
    last = b && root.contains(b) ? b : null;
    if (!b || !last) return;
    if (e.pointerType === 'mouse' || b.matches('.hold,:disabled,[aria-disabled=true]')) return;
    on = b;
    x = e.clientX;
    y = e.clientY;
    b.dataset['down'] = '';
  };
  const move = (e: PointerEvent): void => {
    if (on && Math.abs(e.clientX - x) + Math.abs(e.clientY - y) > 10) off();
  };
  const up = (): void => {
    left = on;
    off();
  };
  const click = (e: MouseEvent): void => {
    tapped = left?.contains(e.target as Node) ? left : null;
    left = null;
    if (tapped) setTimeout(() => (tapped = null));
  };
  const o = { capture: true, passive: true } as const;
  root.addEventListener('pointerdown', down, o);
  root.addEventListener('pointermove', move, o);
  root.addEventListener('click', click, o);
  addEventListener('pointerup', up, o);
  addEventListener('pointercancel', off, o);
  // Safari shows a press only where somebody listens for touches.
  const none = (): void => {};
  root.addEventListener('touchstart', none, { passive: true });
  return () => {
    off();
    root.removeEventListener('pointerdown', down, o);
    root.removeEventListener('pointermove', move, o);
    root.removeEventListener('click', click, o);
    removeEventListener('pointerup', up, o);
    removeEventListener('pointercancel', off, o);
    root.removeEventListener('touchstart', none);
  };
}

/** A tick in the hand, where the phone has one for web pages. Where it hasn't, nothing happens. */
let ticked = 0;
export function tick(ms = 6): void {
  const now = performance.now();
  if (now - ticked < 40) return;
  ticked = now;
  try {
    navigator.vibrate?.(ms);
  } catch {
    /* not allowed here */
  }
}
