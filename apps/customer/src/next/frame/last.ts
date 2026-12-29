/**
 * Somebody who comes back sees their own last screen (`live/last-picture.ts`) as soon as the server has said that it is them, with the time it is from, until
 * the real one is as full. It is one picture: nothing in it can be read or used, and no press on it reaches what lies behind it. A press on what only opens
 * something (`base/opens.ts`) is done on the real control of the same name as soon as that is there. Any other press takes the picture away.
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
  /** A part of Home: how many small charts were drawn on it. */
  readonly inks?: number;
  /** The live one goes on beyond its place: a page that is scrolled. */
  readonly long?: true;
  /** The cards of such a page, each with the strip of the picture that it lies in. */
  readonly cards?: readonly Card[];
}
export interface Card extends Omit<Part, 'long' | 'cards'> {
  /** All of it, also what lies under the dock. Only a live one that stands exactly there is seen by itself: the cards of a page move each other. */
  readonly stood: Place;
}
/** What could be pressed there, the uppermost last. One without a name sends or changes something, or leads to a form for that. */
type Press = readonly [...Place, name?: string];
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
  readonly presses?: readonly Press[];
  /** Where the picture lies in the browser's own store. */
  readonly in: readonly [store: string, file: string];
}
/** After this long it says too little about today, and the app deletes it (`live/last-picture.ts`). */
export const TOO_OLD_MS = 7 * 24 * 3_600_000;
/** What isn't full by then has something of its own to say. */
const MOST_MS = 2_000;
/** Every change of the page is looked at as it comes. This is for what changes without one, such as the candles of a chart. */
const LOOKS_MS = 50;
/** What of the page can change so that something is full, or can be pressed. */
const CHANGES: MutationObserverInit = {
  subtree: true,
  childList: true,
  characterData: true,
  attributeFilter: ['width', 'class', 'open', 'hidden', 'inert', 'disabled', 'data-goes'],
};
/** A finger that was lifted has pressed by then, also when it pressed twice. */
const PRESSED_MS = 500;
/** Something of its own is open over the desk. Its little menus always lie there, closed. This and the next stand in `ui/desk/last-picture.ts` too, because this file comes alone. */
export const OPEN =
  'dialog[open],[role=dialog]:not(dialog,[popover]),[role=alertdialog]:not(dialog,[popover]),[role=menu]:not([popover]),:popover-open';
/** Something in this box is still being read: all of it, or one figure ("Reading…"). */
export const waits = (box: Element): boolean =>
  !!box.querySelector('.pending[role=status]') ||
  [...box.querySelectorAll('.muted')].some((one) => one.textContent?.trimEnd().endsWith('…'));
/** What only opens something, and in which part of the page it stands: a coin can be in several. This stands in `ui/desk/last-picture.ts` too. */
export const nameOf = (one: HTMLElement): string =>
  `${one.dataset['goes']} ${one.closest('[aria-label]:not([data-goes])')?.getAttribute('aria-label') ?? ''}`;
/** A finger that went further than this pushed the page. */
const STILL_PX = 10;
const HEARS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'wheel', 'resize', 'storage'] as const;
const hides = (): boolean => /"hideBalances":true/.test(localStorage.getItem('intafaced.customer.view.v1') ?? '');
/**
 * A line of it that somebody sees, or one figure, says that it is still being read ("Reading your trades…"). An amount that was cut ends like that too, and
 * stays so ("0.0123456…"). This and the next stand in `ui/columns/last-home.ts` too.
 */
export function reads(box: Element): boolean {
  const words = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  while (words.nextNode()) {
    const one = words.currentNode.parentElement!;
    if (/(^|\D)…\s*$/.test(words.currentNode.nodeValue!) && one.offsetWidth && one.getBoundingClientRect().top < innerHeight) return true;
  }
  return false;
}
/** Those that somebody sees: one further down is drawn when it is needed. A canvas that nobody has drawn on yet has no width of its own. */
export const inksOf = (box: Element): number =>
  [...box.querySelectorAll<HTMLElement>('canvas[width]:not(.pool)')].filter(
    (one) => one.offsetWidth && one.getBoundingClientRect().top < innerHeight,
  ).length;
/** So much of what was written in it, by which it may have less to say today. */
const MOST_OF = 0.7;
/**
 * And so much where a part of Home goes ahead of the others: a sentence or a curve that is still to come says nowhere that it is being read. One that has
 * less to say today goes with the last of them.
 */
const NEARLY_ALL = 0.95;
/** As much is written in it as there was, as many small charts are drawn, and a large one has its candles. */
function full(box: Element, { words, inks }: Pick<Part, 'words' | 'inks'>, share = MOST_OF): boolean {
  if ((box.textContent?.length ?? 0) < words * share || waits(box)) return false;
  if (inks !== undefined && (inksOf(box) < inks * 0.7 || reads(box))) return false;
  const all = [...box.querySelectorAll<Drawn>('canvas')];
  return !all.length || !box.querySelector('.chart') || all.some((one) => one.candles);
}
const near = (a: DOMRect, [x, y, w, h]: Place): boolean =>
  [a.x - x * innerWidth, a.y - y * innerHeight, a.width - w * innerWidth, a.height - h * innerHeight].every((by) => Math.abs(by) < 1);
/** A card comes up from below when the page opens. Behind the picture nobody sees that, and until its end it would stand somewhere else. */
function arrive(page: Element): void {
  for (const one of page.getAnimations?.({ subtree: true }) ?? []) if ('animationName' in one && one.animationName === 'rise') one.finish();
}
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
  if (frame.over) return;
  const { shade } = frame,
    host = shade.host as HTMLElement,
    /** The real one, as soon as it is on the page. */
    real = (): Element | null => document.querySelector(`#root :is(${frame.real})`),
    find = (who: Who): (Unpacked & { who: Who; is: Shown }) | null => {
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
  // Unpacked ahead for whoever is likely. It is on the page only once the server has said that it is them.
  let one = find(frame.who),
    /** The picture, as long as it lies on the page. Out of sight it only catches what was meant for it. */
    up: HTMLImageElement | null = null,
    seen = false,
    /**
     * Until when a press that began before the real desk stood, or on the picture, isn't over. A browser looks for what a finger pressed only once it is
     * lifted, however long that takes: were the picture gone by then, the finger would press whatever the real desk has there.
     */
    pressed = frame.finger === undefined ? 0 : Infinity,
    /** The finger that began it. A mouse may move beside it, and a second finger is no press. */
    finger = frame.finger,
    timer: ReturnType<typeof setTimeout> | undefined,
    /** What they pressed to open it, until the real one is there. It looks pressed so long. */
    aim: { readonly name: string; readonly who: Who; readonly x: number; readonly y: number; readonly mark: HTMLElement } | null = null,
    looks: ReturnType<typeof setTimeout> | undefined,
    /** After this the real one isn't coming any more. */
    most = Infinity;
  /** Somebody signed out, changed the account, the desk or the window, or hid their amounts, here or in another tab. */
  const stale = (): boolean => !one || frame.note(one.who) !== one.note || one.is.sign !== frame.sign(one.who) || hides();

  /** They did something else since, or somebody else is here: then it isn't opened any more. */
  const drop = (): void => {
    if (!aim) return;
    clearTimeout(looks);
    comes.disconnect();
    most = Infinity;
    aim.mark.remove();
    aim = null;
    if (frame.over && !up) end();
  };
  const take = ({ clientX: x, clientY: y }: PointerEvent): boolean => {
    const at = one!.is.presses?.findLast(
      ([left, top, w, h]) => x >= left * innerWidth && x < (left + w) * innerWidth && y >= top * innerHeight && y < (top + h) * innerHeight,
    );
    if (!at?.[4]) return false;
    const mark = document.createElement('div'),
      lit = document.createElement('i');
    mark.style.cssText = `position:absolute;z-index:1;inset:0;pointer-events:none;clip-path:${up!.style.clipPath || 'none'}`;
    const [left, top, w, h] = at.map((n) => `${Number(n) * 100}%`);
    lit.style.cssText = `position:absolute;left:${left};top:${top};width:${w};height:${h};border-radius:6px;background:#ffffff1f;box-shadow:inset 0 0 0 1px #ffffff80`;
    mark.append(lit);
    shade.append(mark);
    aim = { name: at[4], who: frame.who, x, y, mark };
    // Speculatively preload a phone room chunk on pointerdown so it downloads before pointerup.
    const roomMatch = /^(markets|money|activity)\b/.exec(at[4]);
    if (roomMatch) frame.preloadRoom?.(roomMatch[1]!);
    return true;
  };
  /** The finger is up. Now the real control does it, once, as soon as it stands there and nothing lies over it. */
  const carry = (): void => {
    if (!aim) return;
    const { name, who } = aim,
      now = performance.now(),
      it = [...document.querySelectorAll<HTMLElement>('#root [data-goes]')].find(
        (el) => nameOf(el) === name && el.offsetWidth && !el.closest('[inert],[hidden],:disabled'),
      );
    if (who !== frame.who || now > most) return drop();
    if (!it || real()?.querySelector(OPEN)) {
      if (most === Infinity && frame.over) most = now + MOST_MS;
      clearTimeout(looks);
      looks = setTimeout(carry, LOOKS_MS);
      return;
    }
    frame.touched = true;
    away();
    drop();
    const field = it.querySelector('input');
    if (field) field.focus();
    else it.click();
  };
  /** Hears of the real control before it is even drawn. */
  const comes = new MutationObserver(carry);

  /** Looks once more at what is left of the picture, before the page's next drawing and once for each. */
  let look = (): void => {},
    asked = false;
  const fills = new MutationObserver(() => {
    if (asked) return;
    asked = true;
    requestAnimationFrame(() => {
      asked = false;
      look();
    });
  });
  /** The only way out, whatever the reason: out of sight at once, and off the page when nothing that was meant for it can reach the desk any more. */
  const away = (): void => {
    if (!up) return;
    clearTimeout(timer);
    fills.disconnect();
    seen = frame.shown = false;
    up.style.opacity = '0';
    aim?.mark.remove();
    up.style.clipPath = 'none';
    if (performance.now() < pressed) {
      timer = setTimeout(away, LOOKS_MS);
      return;
    }
    up.remove();
    up = null;
    host.setAttribute('inert', '');
    performance.mark(`${host.id}-last-over`);
    if (frame.over && !aim) end();
  };
  const touch = (): void => {
    drop();
    if (!seen) return;
    frame.touched = true;
    // Before the real desk is there, there is nothing better to see.
    if (frame.over || real()) away();
  };
  const heard = (e: Event): void => {
    const { type, pointerId, buttons } = e as PointerEvent,
      down = type === 'pointerdown',
      its = pointerId === finger,
      held = pressed === Infinity;
    // On an open place beside what is left of the picture lies the real desk, and that is pressed.
    if (down && (!frame.over || e.target === host)) {
      pressed = Infinity;
      finger = pointerId;
    } else if (type === 'pointerup' && its && pressed) pressed = performance.now() + PRESSED_MS;
    // The browser took it over, or its own menu came in between and nobody heard the end.
    else if (its && (type === 'pointercancel' || (type === 'pointermove' && pressed === Infinity && !buttons))) pressed = 0;
    if (down) {
      drop();
      if (!seen || e.target !== host || (e as PointerEvent).button || !take(e as PointerEvent)) touch();
    } else if (type === 'wheel' && real()) touch();
    else if (aim && its && held) {
      if (type === 'pointerup') {
        const roomMatch = /^(markets|money|activity)\b/.exec(aim.name);
        if (roomMatch && !real()) window.__ifcIntent = { room: roomMatch[1] as 'markets' | 'money' | 'activity', at: performance.now() };
        const root = document.getElementById('root');
        if (root) comes.observe(root, CHANGES);
        carry();
      }
      // A push, and no press. Or nobody heard its end.
      else if (!pressed || Math.hypot((e as PointerEvent).clientX - aim.x, (e as PointerEvent).clientY - aim.y) > STILL_PX) touch();
    }
    // A browser says "resize" too when nothing changed, right after a page opened.
    else if ((type === 'resize' || type === 'storage') && stale()) {
      if (type === 'storage') drop();
      away();
    }
  };
  for (const what of HEARS) addEventListener(what, heard, { capture: true, passive: true });
  const end = (): void => {
    for (const what of HEARS) removeEventListener(what, heard, { capture: true });
    host.remove();
  };
  /** Those that went down while the picture stood there and aren't up yet. */
  const down = new Set<string>();
  let until = 0;
  frame.key = (e) => {
    const now = performance.now(),
      goes = e.type === 'keydown';
    if (goes) drop();
    // The end of one was heard by nobody: a Mac tells of none while ⌘ is down, and another window may have come in between.
    if (now > until) down.clear();
    if (goes ? !seen && !down.size : !down.has(e.code)) return;
    until = now + MOST_MS;
    if (goes) down.add(e.code);
    else if (e.key === 'Meta') down.clear();
    else down.delete(e.code);
    // Until the real desk is there only its search listens (`base/desk-entry.ts`), and what they write in a field stays theirs: who writes fast has the next
    // key down before the one before it is up.
    if (real() && !(document.activeElement instanceof HTMLInputElement)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    touch();
  };

  const show = (): void => {
    const { who } = frame;
    if (one?.who !== who) one = find(who);
    const now = one;
    if (!now) return;
    now.here.then(
      () => {
        // Meanwhile the desk may have come, or it isn't theirs to see any more. The app's own words may stand in front of the frame already (`first.ts`).
        if (frame.over || up || host.matches('.behind') || frame.who !== who || stale()) return;
        const earlyRoom = window.__ifcIntent?.room;
        if (earlyRoom && earlyRoom !== 'home' && earlyRoom !== 'search') return;
        up = now.image;
        up.draggable = false;
        // From here on a press on an old figure goes to the picture. One that is quick is here before the empty frame is drawn, and lies over that too.
        up.style.cssText = 'position:absolute;z-index:1;inset:0;width:100%;height:100%;pointer-events:auto';
        host.removeAttribute('inert');
        shade.append(up);
        seen = frame.shown = true;
        // It comes under a finger that is down already.
        frame.touched ||= performance.now() < pressed;
        performance.mark(`${host.id}-last`);
      },
      () => undefined,
    );
  };
  frame.known = show;
  frame.away = (moved) => {
    if (!moved) drop();
    away();
  };
  if (frame.said) show();

  frame.stays = (desk) => {
    // Beside what is left of it lies the real one.
    for (const part of [...shade.children].filter((one) => one !== up && one !== aim?.mark && !one.matches('style, link'))) part.remove();
    if (!desk) drop();
    if (!up) {
      if (aim) return true;
      end();
      return false;
    }
    // Something else stands there, or they want the real one.
    if (!desk || !seen || frame.touched) {
      away();
      return true;
    }
    const { is } = one!,
      until = performance.now() + MOST_MS;
    let left: (Part & { box: Element })[] = [];
    const there = (card: Card): boolean => {
      const one = desk.querySelector(card.is);
      return !!one && near(one.getBoundingClientRect(), card.stood) && full(one, card, NEARLY_ALL);
    };
    look = () => {
      if (!seen) return;
      if (left.some(({ cards }) => cards)) arrive(desk);
      if (left.every((part) => full(part.box, part))) return away();
      left = left.flatMap((part) => {
        if (!part.cards) return full(part.box, part, part.inks === undefined ? MOST_OF : NEARLY_ALL) ? [] : [part];
        const cards = part.cards.filter((card) => !there(card));
        return cards.length ? [{ ...part, cards }] : [];
      });
      if (!left.length || !desk.isConnected || performance.now() > until || desk.querySelector(OPEN)) return away();
      const what = shape([...left.flatMap(({ at, cards }) => cards?.map((card) => card.at) ?? [at]), is.foot]);
      up!.style.clipPath = what;
      if (aim) aim.mark.style.clipPath = what;
      clearTimeout(timer);
      timer = setTimeout(look, LOOKS_MS);
    };
    // Ahead of the first look of the glass, which would lie beside them.
    if (is.boxes.some(({ cards }) => cards)) arrive(desk);
    // A page out of sight draws nothing, so it never comes that far.
    timer = setTimeout(away, MOST_MS);
    // Where the boxes stand is worked out for the next drawing. To ask now would have the browser do it twice, while the desk still comes.
    requestAnimationFrame(() => {
      if (!seen) return;
      clearTimeout(timer);
      left = is.boxes.flatMap((one) => {
        const box = desk.querySelector(one.is);
        return box && (one.long || near(box.getBoundingClientRect(), one.at)) ? [{ ...one, box }] : [];
      });
      // The desk is drawn first, under the picture. Cutting that anew is work for the drawing after it.
      timer = setTimeout(() => {
        look();
        if (seen) fills.observe(desk, CHANGES);
      });
    });
    return true;
  };
}
