/**
 * Somebody who comes back sees their own last screen (`live/last-picture.ts`) as soon as the server has said that it is them, with the time it is from, until
 * the real one is as full. It is one picture: nothing in it can be pressed, read or used, and a press on it takes it away and reaches nothing behind it.
 *
 * When the real desk stands, each box of the picture goes in the moment the box behind it is as full, and the foot, which says how old it is, goes last.
 */
import type { Drawn } from '../enter/load';
import type { Frame, Unpacked, Who } from './frame';

/** In shares of the window. */
type Place = readonly [x: number, y: number, w: number, h: number];
interface Part {
  readonly is: string;
  readonly at: Place;
  readonly words: number;
  /** The live one goes on beyond its place: a page that is scrolled. */
  readonly long?: true;
}
export interface Shown {
  readonly at: number;
  /** How the desk stood (`sign.ts`): only there every box lies over itself. */
  readonly sign: string;
  /** Of the desk alone. */
  readonly market?: string;
  /** Each part of it, by the selector that finds the live one. */
  readonly boxes: readonly Part[];
  /** The place that says from when it is. */
  readonly foot: Place;
  /** Where the picture lies in the browser's own store. */
  readonly in: readonly [store: string, file: string];
}
/** After this long it says too little about today, and the app deletes it (`live/last-picture.ts`). */
export const TOO_OLD_MS = 7 * 24 * 3_600_000;
/** What isn't full by then has something of its own to say. */
const MOST_MS = 2_000;
const LOOKS_MS = 50;
/** A finger that was lifted has pressed by then. */
const PRESSED_MS = 500;
/** Something of its own is open over the desk. Its little menus always lie there, closed. This and the next stand in `ui/desk/last-picture.ts` too, because this file comes alone. */
export const OPEN =
  'dialog[open],[role=dialog]:not(dialog,[popover]),[role=alertdialog]:not(dialog,[popover]),[role=menu]:not([popover]),:popover-open';
/** Something in this box is still being read: all of it, or one figure ("Reading…"). */
export const waits = (box: Element): boolean =>
  !!box.querySelector('.pending[role=status]') ||
  [...box.querySelectorAll('.muted')].some((one) => one.textContent?.trimEnd().endsWith('…'));
const ENDS = ['pointerdown', 'keydown', 'wheel', 'resize'] as const,
  PRESS = ['pointerdown', 'pointerup', 'pointercancel', 'click'] as const;

const hides = (): boolean => /"hideBalances":true/.test(localStorage.getItem('intafaced.customer.view.v1') ?? '');
/** As much is written in it as there was, and a chart has its candles. */
function full(box: Element, words: number): boolean {
  if ((box.textContent?.length ?? 0) < words * 0.7 || waits(box)) return false;
  const all = [...box.querySelectorAll<Drawn>('canvas')];
  return !all.length || !box.querySelector('.chart') || all.some((one) => one.candles);
}
const near = (a: DOMRect, [x, y, w, h]: Place): boolean =>
  [a.x - x * innerWidth, a.y - y * innerHeight, a.width - w * innerWidth, a.height - h * innerHeight].every((by) => Math.abs(by) < 1);
/** The places that stay, as one shape. Between two of them it goes through a corner, without any width. */
export const shape = (places: readonly Place[]): string =>
  `polygon(${places
    .flatMap(([x, y, w, h]) => [
      [0, 0],
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
      [x, y],
      [0, 0],
    ])
    .map((spot) => spot.map((n) => `${n * 100}%`).join(' '))
    .join()})`;

export default function last(frame: Frame): void {
  const find = (who: Who): (Unpacked & { who: Who; is: Shown }) | null => {
    const note = frame.note(who);
    if (note === null) return null;
    try {
      const is = JSON.parse(note) as Shown,
        market = new URLSearchParams(location.search).get('symbol') ?? 'BTC-PERP';
      if (is.sign !== frame.sign(who) || (is.market ?? market) !== market || Date.now() - is.at > TOO_OLD_MS || hides()) return null;
      return { ...frame.unpack(note), who, is };
    } catch {
      return null;
    }
  };
  /**
   * Until when a press that began on the picture isn't over. A browser looks for what a finger pressed only once it is lifted: were the picture gone by then,
   * the finger would press whatever the real desk has there.
   */
  let pressed = 0;
  const press = ({ type, target }: Event): void => {
    const down = type === 'pointerdown';
    if (down ? target === frame.shade.host : pressed)
      pressed = performance.now() + (down ? MOST_MS : type === 'pointerup' ? PRESSED_MS : 0);
  };
  // Unpacked ahead for whoever is likely. It is on the page only once the server has said that it is them.
  let one = find(frame.who);
  const show = (): void => {
    const { who } = frame;
    if (one?.who !== who) one = find(who);
    const now = one;
    if (!now) return;
    now.here.then(
      () => {
        // Meanwhile the desk may have come, or somebody signed out, changed the account or hid their amounts in another tab.
        // The app's own words may stand in front of the frame already (`first.ts`).
        if (frame.over || frame.shown || frame.shade.host.firstChild || frame.who !== who || frame.note(who) !== now.note || hides())
          return;
        // From here on a press on an old figure goes to the picture.
        now.image.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:auto';
        frame.shade.host.removeAttribute('inert');
        for (const what of PRESS) addEventListener(what, press, { capture: true, passive: true });
        frame.shade.append(now.image);
        frame.shown = true;
        performance.mark(`${frame.shade.host.id}-last`);
      },
      () => undefined,
    );
  };
  frame.known = show;
  if (frame.said) show();

  frame.stays = (desk) => {
    if (!frame.shown || !one) return false;
    const { is, image } = one,
      host = frame.shade.host as HTMLElement,
      until = performance.now() + MOST_MS;
    let left: (Part & { box: Element })[] = [];
    const gone = (): void => {
      clearTimeout(timer);
      if (performance.now() < pressed) {
        // Nobody sees it any more, and it stays under the finger.
        image.style.opacity = '0';
        image.style.clipPath = 'none';
        timer = setTimeout(gone, LOOKS_MS);
        return;
      }
      for (const what of ENDS) removeEventListener(what, gone, { capture: true });
      for (const what of PRESS) removeEventListener(what, press, { capture: true });
      host.remove();
      performance.mark(`${host.id}-last-over`);
    };
    const look = (): void => {
      left = left.filter(({ box, words }) => !full(box, words));
      if (!left.length || !desk.isConnected || performance.now() > until || desk.querySelector(OPEN)) return gone();
      image.style.clipPath = shape([...left.map(({ at }) => at), is.foot]);
      timer = setTimeout(look, LOOKS_MS);
    };
    // A page out of sight draws nothing, so it never comes that far.
    let timer = setTimeout(gone, MOST_MS);
    for (const what of ENDS) addEventListener(what, gone, { capture: true, passive: true });
    for (const one of [...frame.shade.children]) if (one !== image && !one.matches('style, link')) one.remove();
    // Where the boxes stand is worked out for the next drawing. To ask now would have the browser do it twice, while the desk still comes.
    requestAnimationFrame(() => {
      if (!host.isConnected) return;
      clearTimeout(timer);
      left = is.boxes.flatMap((one) => {
        const box = desk.querySelector(one.is);
        return box && (one.long || near(box.getBoundingClientRect(), one.at)) ? [{ ...one, box }] : [];
      });
      // The desk is drawn first, under the picture. Cutting that anew is work for the drawing after it.
      timer = setTimeout(look);
    });
    return true;
  };
}
