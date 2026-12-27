/**
 * The desk before any file of the app is here. This is a part of the head script (`app/boot.ts`), so the bar, the boxes and the foot are in the page's first
 * picture, each where the real one will stand. Every page loads that script, so what stands here is short: the desk everybody begins on (`begins.ts`), or
 * the places where the boxes of this person stood last. All the rest, and the words, come with the desk's own files (`index.ts`). It goes in the very
 * moment the real desk is whole.
 *
 * Where this version has stood before, its files lie in the browser's cache, and the desk needs every moment for itself. There the boxes are all: the words
 * come only when the desk doesn't.
 *
 * It holds no figure, nothing to press, and of a person only how their boxes stand. It lies in a shadow tree, so nothing that looks for a box of
 * the desk ever finds one here.
 */
import { FRAME } from '../base/first-picture';
import { cap, keys } from '../base/keys';
import { sharpOf, sizeAhead } from '../base/size';
import { BEGINS, HERE } from '../enter/seat-keys';
import { place } from '../ui/desk/boxes/place';
import { begins } from './begins';
import type { Frame, Told, Who } from './frame';
import sheet from './frame.css?inline';
import { h } from './h';
import { roomAt, rooms } from './rooms';

interface Given {
  /** What this address opens in this window. */
  page?: 'desk' | 'home' | 'phone';
  /** The desk's own sheets, in the order in which the app loads them. */
  sheets: readonly string[];
  /** The file with the desk's letters. */
  letters?: string | undefined;
  /** The file with the rest of the frame. */
  rest?: string | undefined;
  /** The name of this version: no two with the same one ask for other files. */
  version?: string | undefined;
  /** Whoever the head script asked. It tells who this is as soon as the server has said so. */
  asked: Told | undefined;
}
/**
 * A real page that isn't whole after this long is seen as it is. Behind the words of Home the frame does no harm, however long a machine without a graphics
 * chip takes for the glass.
 */
const WHOLE_MS = { desk: 600, home: 10_000, phone: 1_500 };
/** Files out of the cache are here by then. */
const CACHED_MS = 250;
/** Later than this it may be something else that the desk waits for, and there is time for words. */
const WORDS_MS = 700;
/** Where the desk's sheets and letters are here before this, the desk is so near that nobody would read a name in the frame. */
const NEAR_MS = 300;
/** So often it looks whether the page has something to do, and so many times in a row it hasn't when it rests. */
const TICK_MS = 50,
  TICKS = 6;

const kept = (where: () => Storage, key: string): string | null => {
  try {
    return where().getItem(key);
  } catch {
    return null;
  }
};
const own = (who: Who, name: string): string | null => kept(() => localStorage, `intafaced.next.${who ?? 'visitor'}.${name}`);
const film = (): string | null => kept(() => sessionStorage, HERE) ?? kept(() => localStorage, BEGINS);
/** Until the server has said it: the one person who was signed in here last and didn't leave, else a visitor. With two of them nobody knows. */
function likely(): Who {
  const all: string[] = [];
  try {
    for (const key of Object.keys(localStorage)) all.push(...(/^intafaced\.next\.([\da-f-]{36})\.last-seen$/i.exec(key)?.slice(1) ?? []));
  } catch {
    // nothing is kept here
  }
  return all.length > 1 ? undefined : (all[0] ?? null);
}
/** Every file the page was written with is here: the app begins, and from then on the desk needs every moment for itself. */
const here = (): boolean =>
  [...document.querySelectorAll<HTMLLinkElement>('link[rel=modulepreload]')].every(({ href }) => performance.getEntriesByName(href).length);
/** When the page has nothing else to do. Where a browser can't say, not before the desk has had its time. */
const idle = (go: () => void): unknown => (typeof requestIdleCallback === 'function' ? requestIdleCallback(go) : setTimeout(go, 2_000));
/** Whether everything that stands in a real desk has come. Its parts may follow it by a moment. */
const whole = (desk: Element): boolean => !desk.querySelector('.box:not([hidden]) > .boxHost > .pending');

/** Home and the phone draw their glass on a canvas, a moment after their words. Before that there would be words on nothing. */
const glazed = (root: Element): boolean => !!root.querySelector('canvas.pool:is([width], .bare), .bare > canvas.pool');

/** True when it asks for the letters of that page itself. */
export default function first({ page: is = 'desk', sheets, letters, rest, version, asked }: Given): boolean {
  const inRoom = (): number => roomAt(location.pathname.replace(/(.)\/+$/, '$1')),
    room = is === 'desk' ? -1 : inRoom();
  // Another address of theirs opens something of its own.
  if (is !== 'desk' && room < 0) return false;
  const page = document.documentElement,
    host = h('div', { id: FRAME, 'aria-hidden': 'true', inert: 'inert' }),
    shade = host.attachShadow({ mode: 'open' }),
    links: HTMLLinkElement[] = [],
    // The version whose desk, Home or phone stood in this browser last.
    stood = `intafaced.next.${is}-files`,
    known = version !== undefined && kept(() => localStorage, stood) === version,
    // A word that needs the letters, though nobody sees it, brings them with the first drawing and ahead of the app's scripts. A hint waits behind those,
    // and for a hint or a `load()` Chrome holds back the page's first picture, up to 100 ms.
    word = h('i', { style: 'position:absolute;visibility:hidden;font:12px Inter' }, 'a');
  if (is !== 'phone') sizeAhead(is);
  host.style.cssText = 'position:fixed;inset:0;z-index:1;pointer-events:none';
  if (is === 'desk') shade.append(h('style', '', sheet));
  page.append(host);

  let begun = false,
    asks = false,
    script: HTMLElement | undefined,
    came: (all: unknown) => void;
  const more = (): void => {
    if (rest && !script) document.head.append((script = h('script', { type: 'module', crossorigin: 'anonymous', src: rest })));
  };
  const words = (): void => {
    if (asks || frame.over) return;
    asks = true;
    more();
    const all = sheets.map((href) => {
      const link = h('link', { rel: 'stylesheet', crossorigin: 'anonymous', href }) as HTMLLinkElement;
      links.push(link);
      return new Promise<unknown>((here, gone) => ((link.onload = here), (link.onerror = gone)));
    });
    shade.prepend(...links);
    if (letters) {
      const face =
        is === 'desk'
          ? new FontFace('Inter', `url(${letters})`, { weight: '400 900' })
          : new FontFace('Glass', `url(${letters})`, { weight: '200 900', stretch: '100% 104%' });
      document.fonts.add(face);
      all.push(face.loaded.then(() => (word.remove(), host.classList.add('named'))));
      if (begun && room < 0) shade.append(word);
    }
    came(Promise.all(all));
  };

  const frame: Frame = {
    who: likely(),
    said: false,
    over: false,
    stands: false,
    begin() {
      if (begun || frame.over) return;
      draw();
      if (letters && asks && room < 0) shade.append(word);
      performance.mark(FRAME);
    },
    search: [cap('mod'), keys('mod K')],
    shade,
    links,
    come: new Promise((go) => (came = go)),
    own,
    film,
    place,
    area: { w: 0, h: 0 },
    drawn: '',
    size: () => `${innerWidth} ${innerHeight} ${sharpOf()}`,
    sign(who) {
      let n = 0;
      for (const c of `${own(who, 'desk:boxes')} ${own(who, 'desk:my-layouts')}`) n = (n * 31 + c.charCodeAt(0)) | 0;
      return [frame.size(), film(), rest, n].join(' ');
    },
    spare: (go) => (here() || performance.now() < NEAR_MS ? rests(go) : go()),
    room() {
      const sharp = sharpOf(),
        main = h('main', 'desk boxes'),
        summit = h(
          'div',
          { class: 'summit', 'data-finish': '1', 'data-asleep': 'true' },
          h('div', 'workArea', h('header', 'topbar'), main, h('footer', 'foot')),
        ),
        was = shade.querySelector('.summit');
      summit.style.setProperty('--px', `${1 / sharp}px`);
      summit.style.setProperty('--one', `${Math.max(1, Math.round(sharp)) / sharp}px`);
      if (was) was.replaceWith(summit);
      else shade.append(summit);
      frame.drawn = frame.size();
      // Known only once the bar and the foot stand, and asking the browser takes a moment.
      const measure = () => (frame.area = { w: main.clientWidth, h: main.clientHeight });
      return { summit, main, measure };
    },
  };
  frame.come.catch(() => undefined);
  /** A slow machine is busy with the app for seconds, and whatever it draws meanwhile the desk waits for. A page that rests waits for something else. */
  const rests = (go: () => void): void => {
    let last = performance.now(),
      calm = 0;
    const tick = setInterval(() => {
      const now = performance.now();
      calm = now - last < TICK_MS * 1.6 ? calm + 1 : 0;
      last = now;
      if (!frame.over && calm < TICKS) return;
      clearInterval(tick);
      if (!frame.over) go();
    }, TICK_MS);
  };
  const draw = (): void => {
    begun = true;
    if (room >= 0) {
      shade.querySelector('div')?.remove();
      const all = h('div');
      all.innerHTML = rooms(is === 'phone', room, frame.who);
      return shade.prepend(all);
    }
    const { who } = frame,
      { main, measure } = frame.room();
    frame.stands = false;
    if (who === undefined) return more();
    let boxes: number[][] = [];
    try {
      const last = JSON.parse(own(who, 'desk:stood') ?? 'null') as (Pick<Frame, 'area'> & { sign: string; boxes: number[][] }) | null;
      if (last?.sign === frame.sign(who)) ({ area: frame.area, boxes } = last);
    } catch {
      // unreadable: as if none stood here
    }
    if (!boxes.length) {
      const { w, h } = measure();
      if (w && h && [film(), own(who, 'desk:boxes'), own(who, 'desk:my-layouts')].every((one) => one === null)) boxes = begins(w, h);
    }
    for (const [x, y, w, tall] of boxes as [number, number, number, number][]) {
      const box = h('div', 'box', h('div', 'boxHost', h('div', 'panel')));
      place(box, { x, y, w, h: tall });
      main.append(box);
    }
    frame.stands = boxes.length > 0;
    // Places that nobody has kept are worked out by the desk's own sums.
    if (!frame.stands) more();
  };
  window.__ifcFrame = frame;
  // Right before the page's first picture is painted. Until then the head script is out of the way, and the question who this is leaves first.
  requestAnimationFrame(frame.begin);
  if (known) {
    setTimeout(() => {
      if (!here()) words();
    }, CACHED_MS);
    setTimeout(() => rests(words), WORDS_MS);
  } else words();

  let soon: ReturnType<typeof setTimeout> | undefined;
  const leave = (desk?: Element | null): void => {
    if (frame.over) return;
    frame.over = true;
    clearTimeout(soon);
    eye.disconnect();
    host.remove();
    performance.mark(`${FRAME}-over`);
    if (!desk) return;
    // It keeps the places for the next visit.
    idle(more);
    if (known || version === undefined) return;
    try {
      localStorage.setItem(stood, version);
    } catch {
      // the next visit is like a first one
    }
  };
  // It is told of every drawing before anybody sees it, so between this and the real desk there is no picture without either.
  const eye = new MutationObserver(() => {
    const root = document.getElementById('root'),
      desk = root?.querySelector(room < 0 ? '.summit' : '.glass, .ph');
    if (!root?.firstElementChild) return;
    // The question to a visitor on the phone comes a moment after the rest of the page. Without one that page has all of this frame at once.
    const asks = is === 'phone' && !!shade.querySelector('strong');
    if (
      !desk ||
      (room < 0
        ? whole(desk)
        : inRoom() !== room || (is === 'phone' && !asks) || (glazed(root) && (!asks || !!root.querySelector('.ft-visitor'))))
    )
      return leave(desk);
    soon ??= setTimeout(() => leave(desk), WHOLE_MS[is]);
    if (is === 'home' && !host.firstChild) {
      // The app's own words stand before its glass does: so long its cards are these, behind the words. An empty canvas would be black.
      host.style.zIndex = '-1';
      host.append(h('style', '', '.pool{visibility:hidden}'));
    }
  });
  eye.observe(page, { childList: true, subtree: true, ...(room < 0 ? {} : { attributeFilter: ['width', 'class'] }) });
  if (asked)
    asked.tell = (userId) => {
      const same = frame.who === userId;
      frame.who = userId;
      frame.said = true;
      if (frame.over) return;
      if (frame.told) frame.told(same);
      else if (!same && begun) draw();
    };
  return !known;
}
