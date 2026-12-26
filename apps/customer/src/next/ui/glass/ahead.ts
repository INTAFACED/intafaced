/**
 * Home, made ready while somebody sits on the desk. The page builds it hidden (`front.tsx`). But a browser fetches, measures and draws only what it shows, so
 * the first way Home paid for all of that at once, in the middle of the fold: its typeface and signs came and moved every line again, each letter was
 * measured for the first time, every kind of drawing was translated for the graphics chip, and the liquid was drawn for the first time. Here all of it is
 * done once before, in small steps, whenever the desk leaves a moment free and the hand rests.
 *
 * What is drawn is a copy: Home itself stays hidden and untouched. The copy lies in a closed frame of its own, so that nobody sees, presses, finds or hears
 * it, and no other code meets it.
 */
import { sleep } from '@intafaced/contracts/sleep';
import { measured } from '../../base/boxes-ahead.tsx';
import { drawAhead, stands } from './liquid.ts';
import { look } from './tone.ts';

/** For so long the hand has to rest before a step. Whoever never rests waits no longer than `AT_MOST` for the next one. */
const RESTS_MS = 200,
  AT_MOST = 3_000;
const HAND = ['pointerdown', 'pointermove', 'wheel', 'keydown'] as const;

const idle = (): Promise<unknown> =>
  new Promise((go) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(go) : setTimeout(go, 60)));
const picture = (): Promise<unknown> => new Promise((go) => requestAnimationFrame(go));
const hidden = (el: Element): boolean => (el as HTMLElement).style.display === 'none';

/** The bar, the rail, the door, and each card of the room. */
const partsOf = (home: HTMLElement): Element[] =>
  [...home.children]
    .flatMap((el) => {
      const cards = [...(el.querySelector('.home')?.children ?? [])];
      return cards.length ? cards : [el];
    })
    .filter((el) => !hidden(el));

/** `size`: how large Home will be drawn, `now`: how large the page is drawn at this moment. */
function frameFor(size: number, now: number): { frame: HTMLElement; take(home: HTMLElement): HTMLElement; dressed: Promise<unknown> } {
  const frame = document.createElement('div'),
    within = frame.attachShadow({ mode: 'closed' }),
    [w, h] = [Math.round(innerWidth / size), Math.round(innerHeight / size)];
  frame.inert = true;
  frame.setAttribute('aria-hidden', 'true');
  // Nothing at all would not be drawn. A thousandth of it is, and changes no dot of the screen. Its edge is cut as that of the desk that is folded away.
  frame.style.cssText = `position:fixed;inset:0;z-index:98;opacity:0.001;pointer-events:none;contain:strict;zoom:${size / now};--vw:calc(1vw / ${size});--vh:calc(1vh / ${size});clip-path:path("M0 0H1V1H0ZM2 0H${w}V${h}H2Z")`;
  const sheets = [...document.querySelectorAll('link[rel=stylesheet], style')].map((sheet) => sheet.cloneNode(true) as HTMLElement);
  within.append(...sheets);
  document.body.append(frame);
  // Their files are here already: the page itself is dressed with them.
  const come = sheets
    .filter((sheet) => sheet instanceof HTMLLinkElement)
    .map((sheet) => new Promise((go) => ['load', 'error'].forEach((what) => sheet.addEventListener(what, go, { once: true }))));
  let copy: HTMLElement | null = null;
  return {
    frame,
    take(home) {
      copy?.remove();
      copy = home.cloneNode(true) as HTMLElement;
      copy.style.removeProperty('display');
      within.append(copy);
      return copy;
    },
    dressed: Promise.all(come),
  };
}
/** Until nothing in it has changed for a while: the page writes in a hidden Home whenever it has time. */
const written = (home: HTMLElement): Promise<void> =>
  new Promise((go) => {
    const end = (): void => {
        clearTimeout(quiet);
        clearTimeout(late);
        come.disconnect();
        go();
      },
      again = (): void => {
        clearTimeout(quiet);
        quiet = setTimeout(end, 250);
      },
      come = new MutationObserver(again),
      late = setTimeout(end, AT_MOST);
    let quiet = setTimeout(end, 250);
    come.observe(home, { childList: true, subtree: true, attributes: true });
  });
/**
 * A hidden Home doesn't know how large it will be, so its lists hold three lines each, and the browser fetches none of its signs. The copy knows, and Home is
 * told: then all of its lines are there, each with its sign, before anybody comes.
 */
async function fill(home: HTMLElement, copy: HTMLElement, gone: () => boolean): Promise<void> {
  const boxes = [...copy.querySelectorAll<HTMLElement>('[data-ahead]')].map(
    (el) => [el.dataset['ahead']!, { w: el.clientWidth, h: el.clientHeight }] as const,
  );
  measured(Object.fromEntries(boxes));
  await written(home);
  if (gone()) return;
  for (const sign of home.querySelectorAll('img')) sign.loading = 'eager';
  await written(home);
}
/** Of the whole copy only this part stands. */
function showOnly(copy: HTMLElement, part: Element): void {
  for (let el = part; el !== copy; el = el.parentElement!)
    for (const one of el.parentElement!.children) (one as HTMLElement).style.display = one === el ? '' : 'none';
}

/** `size`: how large Home will be drawn. It ends when somebody goes there, whatever is left: the page then does the rest itself, as it always did. */
export async function getReady(size: number, over: AbortSignal): Promise<void> {
  let hand = performance.now();
  const touched = (): void => void (hand = performance.now());
  for (const kind of HAND) addEventListener(kind, touched, { capture: true, passive: true, signal: over });
  const free = async (): Promise<void> => {
      const since = performance.now();
      do await (over.aborted ? null : idle());
      while (
        !over.aborted &&
        performance.now() - hand < RESTS_MS &&
        performance.now() - since < AT_MOST &&
        (await sleep(50)) === undefined
      );
    },
    gone = (): boolean => over.aborted || document.hidden;
  // The page builds the hidden Home bit by bit, whenever the desk leaves it time.
  let ink = document.querySelector<HTMLCanvasElement>('canvas.pool');
  while (!ink && !over.aborted) {
    await sleep(100);
    ink = document.querySelector<HTMLCanvasElement>('canvas.pool');
  }
  const home = ink?.parentElement?.querySelector<HTMLElement>(':scope > .glass');
  // Whoever has been there once has all of it.
  if (!ink || !home || stands(ink)) return;
  await document.fonts?.load('500 14px Glass').catch(() => undefined);
  await free();
  if (gone()) return;
  // The liquid goes first. The page waits for each answer of the graphics chip, and that one is busy for long once it draws the copy.
  const w = Math.round(innerWidth / size),
    h = Math.round(innerHeight / size);
  // A browser that can't draw it is asked again by Home itself, which knows what to show then.
  await drawAhead(ink, { tone: look.read(), calm: Number(ink.dataset['calm']) || 0, w, h, free, gone }).catch(() => undefined);
  await free();
  if (gone()) return;
  const { frame, take, dressed } = frameFor(size, Number(document.documentElement.style.zoom) || 1),
    away = (): void => frame.remove();
  over.addEventListener('abort', away, { once: true });
  await Promise.race([dressed, sleep(1_000)]);
  await free();
  if (gone()) return away();
  await fill(home, take(home), gone);
  await free();
  if (gone()) return away();
  const copy = take(home),
    parts = partsOf(copy);
  for (const el of copy.children) (el as HTMLElement).style.display = 'none';
  for (const part of parts) {
    await free();
    if (gone()) break;
    showOnly(copy, part);
    // One picture to draw it, and one more until that has reached the screen.
    await picture();
    await picture();
  }
  away();
}
