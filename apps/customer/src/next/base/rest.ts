/**
 * A room that nobody sees but that stays in the page: the desk while somebody is on Home, and Home while they are on the desk. The app takes such a room out
 * of the picture altogether (`display: none`). The browser then forgets what all of it looks like and where it stands, so the way back styled and laid out
 * every one of its boxes in the middle of the press. Here it rests instead: it is skipped, so it draws nothing, runs no animation, takes no press, no key
 * and no search, and a reader doesn't hear it, but the browser still knows every line of it (`content-visibility`). It keeps the size it was drawn at, too:
 * Home and the desk each have one of their own, and the page takes that of the room that stands (`base/size.ts`).
 *
 * A room that rests has a place, so ask `seen` and never only `getClientRects`.
 */
import { pageZoom } from './page-zoom';

const RESTS = 'data-rests';
/** Said once for the styles (`boot.css`) and for whoever looks for a room that stands. */
export const RESTING = `[${RESTS}]`;
const SIZE = ['zoom', '--vw', '--vh'] as const;
/**
 * Says what no word at all would say, but the app doesn't write it. So as the room stands again, whatever still has it is what the app goes on hiding.
 */
const SHOWN = 'revert-layer';
/** Rooms that keep a size of their own while the page has another one, and that size. */
const kept = new Map<HTMLElement, number>();
/** It takes both words. One that ignored the second would leave a room hidden that this goes on trying to show. */
const able = (): boolean =>
  typeof CSS !== 'undefined' && !!CSS.supports?.('content-visibility', 'hidden') && CSS.supports('display', SHOWN);

/** Whether somebody could see it, as far as rooms go: it has a place, and its room isn't one that rests. */
export const seen = (el: Element): boolean => el.getClientRects().length > 0 && !el.closest(RESTING);

/**
 * What `page` has to be multiplied by to give `size` exactly, as the browser multiplies: in single precision. A last digit that differs is another size to it,
 * and it works out all of the room anew.
 */
export function timesTo(size: number, page: number): number {
  const near = new Float32Array([size / page]),
    step = new Int32Array(near.buffer),
    first = step[0]!;
  for (const by of [0, 1, -1, 2, -2]) {
    step[0] = first + by;
    if (Math.fround(Math.fround(page) * near[0]!) === Math.fround(size)) return by ? near[0]! : size / page;
  }
  return size / page;
}
function fit(el: HTMLElement, size: number): void {
  const page = pageZoom();
  if (page === size) return void SIZE.forEach((name) => el.style.removeProperty(name));
  el.style.zoom = String(timesTo(size, page));
  el.style.setProperty('--vw', `calc(1vw / ${size})`);
  el.style.setProperty('--vh', `calc(1vh / ${size})`);
}
/** It is drawn at the size the page has now, whatever size the page takes from here on. */
export function keepSize(el: HTMLElement, size = pageZoom()): void {
  kept.set(el, size);
  fit(el, size);
}
/** It has the page's own size again. */
export function dropSize(el: HTMLElement): void {
  if (kept.delete(el)) for (const name of SIZE) el.style.removeProperty(name);
}
// The page says so before anybody measures it.
if (typeof window !== 'undefined')
  window.addEventListener(
    'resize',
    () => {
      for (const [el, size] of kept)
        if (el.isConnected) fit(el, size);
        else kept.delete(el);
    },
    true,
  );

/** The rooms of the page, as `front.tsx` draws them: the desk (or the frame of time it lies in) and Home with its liquid. */
const roomsHere = (): HTMLElement[] =>
  [...(document.getElementById('root')?.children ?? [])].filter(
    (el): el is HTMLElement =>
      el instanceof HTMLElement && (el.matches('.summit, .glass, .pool') || el.querySelector(':scope > .summit') !== null),
  );
const sized = (room: HTMLElement): HTMLElement[] =>
  room.matches('.summit, .glass, .pool') ? [room] : [...room.querySelectorAll<HTMLElement>(':scope > .summit')];
const isHidden = (el: HTMLElement): boolean => el.style.display === 'none';
/** Which of the two stands. What it hides of itself, such as the desk of now behind a recorded hour (`ui/desk/recorded/Times.tsx`), doesn't rest. */
let stands = '';
/** Somebody is on the way from one to the other. */
let changes = false;
/** Whether somebody is on the way from one to the other, in the very press. What the first picture can do without waits for it. */
export const onTheWay = (): boolean => changes;
/** Whether what the app draws now is for a room that nobody is on the way to: the desk, built behind Home while nobody needs the page. */
export const builtBehind = (): boolean => stands === 'home' && !changes;
/** A box that comes a moment after its room (`Boxes.tsx`). Until then it lies covered where it was laid out, so that it isn't laid out again. */
const COMES = '.box[data-comes]';
/** What the app hides of a room as it leaves: the room itself, and in each box that stands what is written there from outside (`Boxes.tsx`). */
const hiddenIn = (room: HTMLElement): HTMLElement[] =>
  [room, ...room.querySelectorAll<HTMLElement>('.box:not([hidden]) > .boxHost > *')].filter(isHidden);

const resting = new Map<HTMLElement, MutationObserver>();
const mayRest = (room: HTMLElement): boolean =>
  isHidden(room) && !resting.has(room) && (room.matches('.glass, .pool') ? 'home' : 'desk') !== stands;
/** The room that goes keeps its size. Call it before the page takes that of the next one. */
export function leaving(): void {
  changes = true;
  if (able()) for (const room of roomsHere()) if (!isHidden(room) && !resting.has(room)) for (const el of sized(room)) keepSize(el);
}
/** Whatever the app has hidden of the room that doesn't stand rests from now on. Call it before the browser looks at the page again: what it has forgotten by then is gone. */
export function restHidden(): void {
  if (!able()) return;
  for (const room of roomsHere()) {
    if (!mayRest(room)) continue;
    const stand = (): void => hiddenIn(room).forEach((el) => el.style.setProperty('display', SHOWN));
    for (const el of sized(room)) el.setAttribute(RESTS, '');
    stand();
    // The app goes on working on what it has hidden, and hides it once more.
    const again = new MutationObserver(() => {
      // Or it shows it after all, without anybody going from one room to the other.
      if (!room.style.display) return rouse(room);
      stand();
      // What it just did itself is no news.
      again.takeRecords();
    });
    again.observe(room, { attributes: true, attributeFilter: ['style'], subtree: true });
    resting.set(room, again);
  }
}
type Ahead = (room: HTMLElement, size: number) => (() => void) | void;
const ahead = new Set<Ahead>();
/**
 * Whoever puts something of a room in its place by hand, once it stands, does so here for one that is only laid out, at `size`. What `f` returns is called
 * when all of it has its place, so that it can be measured. Returns what ends it.
 */
export function whenLaidOut(f: Ahead): () => void {
  ahead.add(f);
  return () => void ahead.delete(f);
}
/**
 * A room that was built behind the other one and has never stood: it is styled and laid out once, as large as it will be, and rests. Otherwise the first way
 * there pays for all of that. It takes the page 30 to 100 ms at a stroke, so call it when nobody needs the page, and once more when the app has drawn what
 * was measured.
 */
export function layOutHidden(size: number): void {
  if (!able()) return;
  const then: ((() => void) | void)[] = [];
  for (const room of roomsHere()) {
    if (!mayRest(room)) continue;
    for (const f of ahead) then.push(f(room, size));
    for (const el of sized(room)) keepSize(el, size);
  }
  restHidden();
  // Asking where one of its parts is makes the browser find out for all of them. What it finds, it keeps.
  for (const room of resting.keys()) for (const el of sized(room)) el.firstElementChild?.getBoundingClientRect();
  for (const f of then) f?.();
}
function rouse(room: HTMLElement): void {
  resting.get(room)?.disconnect();
  resting.delete(room);
  for (const el of [room, ...room.querySelectorAll<HTMLElement>('.boxHost > *')])
    if (el.style.display.startsWith('revert') && !el.closest(COMES)) el.style.setProperty('display', 'none', 'important');
  for (const el of sized(room)) {
    el.removeAttribute(RESTS);
    dropSize(el);
  }
}
/** The rooms of `is` stand again, the desk or Home. Call it as soon as the app shows it. */
export function wake(is: string): void {
  stands = is;
  changes = false;
  for (const room of resting.keys()) rouse(room);
}
