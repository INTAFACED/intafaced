/**
 * Home, made ready while somebody sits on the desk. The page builds it hidden (`front.tsx`). A browser fetches, measures and draws only what is shown, so the
 * first way Home paid for all of that at once, in the middle of the fold: its typeface and signs came and moved every line again, each letter was measured
 * for the first time, and the liquid was drawn for the first time. Here it is all done once before, in small steps, whenever the desk leaves a moment free
 * and the hand rests. Nothing of it is seen, and Home stays as hidden as it was.
 */
import { drawAhead, stands } from './liquid.ts';
import { look } from './tone.ts';

/** For so long the hand has to rest before a step. Whoever never rests waits no longer than `AT_MOST` for the next one. */
const RESTS_MS = 200,
  AT_MOST = 3_000;
const HAND = ['pointerdown', 'pointermove', 'wheel', 'keydown'] as const;

const idle = (): Promise<unknown> =>
  new Promise((go) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(go) : setTimeout(go, 60)));
const wait = (ms: number): Promise<unknown> => new Promise((go) => setTimeout(go, ms));

/**
 * Lays one part of the hidden Home out as it will stand, and hides it again before anything else runs: nothing is drawn of it, and no other code ever sees it
 * standing there. From then on the browser knows its letters and has asked for its signs. `zoom`: Home's size, seen from that of the desk.
 */
function layOut(root: HTMLElement, part: HTMLElement, size: number, zoom: number): void {
  const was = new Map<HTMLElement, string | null>(),
    set = (el: HTMLElement, name: string, value: string): void => {
      if (!was.has(el)) was.set(el, el.getAttribute('style'));
      el.style.setProperty(name, value, 'important');
    };
  for (let el = part; el !== root; el = el.parentElement!)
    for (const one of el.parentElement!.children) if (one !== el && one instanceof HTMLElement) set(one, 'display', 'none');
  set(root, 'visibility', 'hidden');
  set(root, 'zoom', String(zoom));
  set(root, '--vw', `calc(1vw / ${size})`);
  set(root, '--vh', `calc(1vh / ${size})`);
  root.style.removeProperty('display');
  part.getBoundingClientRect();
  for (const [el, style] of was) {
    if (style === null) el.removeAttribute('style');
    else el.setAttribute('style', style);
  }
}
/** The bar, the rail, the door, and each card of the room. */
const partsOf = (root: HTMLElement): HTMLElement[] =>
  [...root.children].flatMap((el) => {
    const cards = [...(el.querySelector('.home')?.children ?? [])];
    return (cards.length ? cards : [el]).filter((one): one is HTMLElement => one instanceof HTMLElement);
  });

/** `size`: how large Home will be drawn. It ends when somebody goes there, whatever is left: the page then does the rest itself, as it always did. */
export async function getReady(size: number, over: AbortSignal): Promise<void> {
  let hand = performance.now();
  const touched = (): void => void (hand = performance.now());
  for (const kind of HAND) addEventListener(kind, touched, { capture: true, passive: true, signal: over });
  const free = async (): Promise<void> => {
      const since = performance.now();
      do await (over.aborted ? null : idle());
      while (!over.aborted && performance.now() - hand < RESTS_MS && performance.now() - since < AT_MOST && (await wait(50)) === undefined);
    },
    gone = (): boolean => over.aborted || document.hidden;
  // The page builds the hidden Home bit by bit, whenever the desk leaves it time.
  let ink = document.querySelector<HTMLCanvasElement>('canvas.pool');
  while (!ink && !over.aborted) {
    await wait(100);
    ink = document.querySelector<HTMLCanvasElement>('canvas.pool');
  }
  const root = ink?.parentElement?.querySelector<HTMLElement>(':scope > .glass');
  // Whoever has been there once has all of it.
  if (!ink || !root || stands(ink)) return;
  await document.fonts?.load('500 14px Glass').catch(() => undefined);
  for (const part of partsOf(root)) {
    await free();
    if (gone() || root.style.display !== 'none') return;
    if (part.isConnected) layOut(root, part, size, size / (Number(document.documentElement.style.zoom) || 1));
  }
  await free();
  if (gone() || !ink.isConnected) return;
  await drawAhead(ink, { tone: look.read(), w: Math.round(innerWidth / size), h: Math.round(innerHeight / size), free, gone });
}
