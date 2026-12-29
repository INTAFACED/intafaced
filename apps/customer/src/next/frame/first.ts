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
import { place } from '../ui/desk/boxes/place';
import { begins } from './begins';
import { FLAT } from './flat';
import type { Frame, Told, Unpacked, Who } from './frame';
import sheet from './frame.css?inline';
import { h } from './h';
import type { Shown } from './last';
import { roomAt, rooms } from './rooms';
import { film, kept, own, sign, size } from './sign';

interface Given {
  /** What this address opens in this window. */
  page?: 'desk' | 'home' | 'phone';
  /** The desk's own sheets, in the order in which the app loads them. */
  sheets: readonly string[];
  /** The file with the desk's letters. */
  letters?: string | undefined;
  /** The file with the rest of the frame. */
  rest?: string | undefined;
  /** The file that shows a returning person their last picture. */
  last?: string | undefined;
  /** The name of this version: no two with the same one ask for other files. */
  version?: string | undefined;
  /** Whoever the head script asked. It tells who this is as soon as the server has said so, unless the app asked first (`Frame.tell`). */
  asked: Told | undefined;
  /** Lazy phone room chunks for 0 ms speculative preload when a dock tab is tapped before the app boots. */
  roomFiles?: Readonly<Record<string, readonly string[]>> | undefined;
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
const glassOf = (root: Element): HTMLCanvasElement | null => root.querySelector('canvas.pool:is([width], .bare), .bare > canvas.pool');
/**
 * What the page asks of the graphics chip stands there a moment later, and until then the canvas is black: on a first visit up to 0.2 s. The glass also
 * follows a card that has only just come by one picture.
 */
const drawn = (glass: HTMLCanvasElement, go: () => void): void => {
  if (glass.matches('.bare, .bare > *')) return go();
  const next = (then: () => void) => requestAnimationFrame(then);
  next(() =>
    next(() => {
      const gl = glass.getContext('webgl2'),
        all = gl?.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0),
        look = (): void => {
          if (all && !gl!.isContextLost() && gl!.getSyncParameter(all, gl!.SYNC_STATUS) !== gl!.SIGNALED) next(look);
          else go();
        };
      gl?.flush();
      look();
    }),
  );
};

/** True when it asks for the letters of that page itself. */
export default function first({ page: is = 'desk', sheets, letters, rest, last, version, asked, roomFiles }: Given): boolean {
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
    known = version !== undefined && kept(stood) === version,
    // A word that needs the letters, though nobody sees it, brings them with the first drawing and ahead of the app's scripts. A hint waits behind those,
    // and for a hint or a `load()` Chrome holds back the page's first picture, up to 100 ms.
    word = h('i', { style: 'position:absolute;visibility:hidden;font:12px Inter' }, 'a');
  if (is !== 'phone') sizeAhead(is);
  host.style.cssText = 'position:fixed;inset:0;z-index:1;pointer-events:none';
  if (is === 'desk') shade.append(h('style', '', sheet));
  // Ahead of the app, so that with its own `z-index` gone it lies behind all of that.
  page.insertBefore(host, document.body);

  let begun = false,
    asks = false,
    came: (all: unknown) => void;
  const files = new Set<string | undefined>([undefined]),
    load = (src?: string): void => {
      if (!files.has(src))
        document.head.append(
          // Their picture comes ahead of the app's start: behind it, it would wait until that has run.
          h('script', { type: 'module', crossorigin: 'anonymous', src: src!, fetchpriority: src === last ? 'high' : '' }),
        );
      files.add(src);
    },
    preloaded = new Set<string>(),
    preloadRoom = (name: string): void => {
      for (const href of roomFiles?.[name] ?? []) {
        if (preloaded.has(href)) continue;
        preloaded.add(href);
        document.head.append(
          href.endsWith('.js')
            ? h('link', { rel: 'modulepreload', crossorigin: 'anonymous', href, fetchpriority: 'high' })
            : h('link', { rel: 'preload', as: 'style', crossorigin: 'anonymous', href }),
        );
      }
    },
    more = (): void => load(rest),
    // The app's own start keeps the page busy for a good while. A picture that is ready before stands there as soon as the server has said who this is.
    lastOne = (): void => {
      const note = frame.note(frame.who);
      // One of another desk or another window would never be shown.
      if (!note?.includes(JSON.stringify(frame.sign(frame.who)))) return;
      frame.unpack(note);
      load(last);
    };
  let ahead: Unpacked | undefined;
  const words = (): void => {
    if (asks || frame.over || frame.shown) return;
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
    shown: false,
    touched: false,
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
    real: room < 0 ? '.summit' : '.glass, .ph',
    note: (who) => (who === undefined || room > 0 ? null : own(who, room < 0 ? 'last-picture' : 'home-picture')),
    own,
    film,
    rest,
    place,
    preloadRoom,
    area: { w: 0, h: 0 },
    drawn: '',
    size,
    sign: room < 0 ? sign : () => `${is} ${size()}`,
    tell(userId) {
      const same = frame.who === userId;
      if (same && frame.said) return;
      if (!same) frame.away?.();
      frame.who = userId;
      frame.said = true;
      if (frame.over) return;
      lastOne();
      frame.known?.();
      if (frame.told) frame.told(same);
      else if (!same && begun) draw();
    },
    unpack(note) {
      if (ahead?.note === note) return ahead;
      const image = new Image(),
        get = async (): Promise<void> => {
          const [cacheName, file] = (JSON.parse(note) as Pick<Shown, 'in'>).in,
            got = await caches.match(file, { cacheName });
          image.src = URL.createObjectURL(await got!.blob());
          await image.decode().finally(() => URL.revokeObjectURL(image.src));
        };
      ahead = { note, image, here: get() };
      ahead.here.catch(() => undefined);
      return ahead;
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
      frame.drawn = size();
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
      const stood = JSON.parse(own(who, 'desk:stood') ?? 'null') as (Pick<Frame, 'area'> & { sign: string; boxes: number[][] }) | null;
      if (stood?.sign === `${rest} ${sign(who)}`) ({ area: frame.area, boxes } = stood);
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
  // Nobody can listen for a key or a finger before this script does.
  for (const what of ['keydown', 'keyup']) addEventListener(what, (e) => frame.key?.(e as KeyboardEvent), true);
  // Capture 0 ms phone dock/search taps on the static shell before last.js or React even load.
  let earlyTap: { id: number; room: 'home' | 'markets' | 'money' | 'activity' | 'search'; x: number; y: number } | null = null;
  const hitRoom = (x: number, y: number): 'home' | 'markets' | 'money' | 'activity' | 'search' | null => {
    for (const el of shade.querySelectorAll<HTMLElement>('[data-room]')) {
      const b = el.getBoundingClientRect();
      if (b.width > 0 && x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) {
        const r = el.dataset['room'];
        if (r === 'home' || r === 'markets' || r === 'money' || r === 'activity' || r === 'search') return r;
      }
    }
    return null;
  };
  const onPointer = (e: Event): void => {
    const pe = e as PointerEvent;
    if (e.type === 'pointerdown') {
      if (is === 'phone' && !frame.over && !frame.shown && !pe.button && !document.getElementById('root')?.firstElementChild) {
        const hit = hitRoom(pe.clientX, pe.clientY);
        if (hit) {
          earlyTap = { id: pe.pointerId, room: hit, x: pe.clientX, y: pe.clientY };
          for (const p of shade.querySelectorAll('nav p[data-room]')) p.classList.toggle('on', p.getAttribute('data-room') === hit);
          preloadRoom(hit);
          return;
        }
      }
      frame.finger = pe.pointerId;
      return;
    }
    if (e.type === 'pointermove') {
      if (earlyTap && pe.pointerId === earlyTap.id && Math.hypot(pe.clientX - earlyTap.x, pe.clientY - earlyTap.y) > 10) earlyTap = null;
      return;
    }
    if (earlyTap && pe.pointerId === earlyTap.id) {
      const tap = earlyTap;
      earlyTap = null;
      if (e.type === 'pointerup') {
        window.__ifcIntent = { room: tap.room, at: performance.now() };
        if (tap.room !== 'home' && tap.room !== 'search') frame.away?.(true);
      }
      return;
    }
    frame.finger = undefined;
  };
  for (const what of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) addEventListener(what, onPointer, true);
  // Right before the page's first picture is painted. Until then the head script is out of the way, and the question who this is leaves first.
  requestAnimationFrame(frame.begin);
  if (known) {
    setTimeout(() => {
      if (!here()) words();
    }, CACHED_MS);
    setTimeout(() => rests(words), WORDS_MS);
  } else words();
  lastOne();

  let soon: ReturnType<typeof setTimeout> | undefined,
    veil: HTMLElement | undefined,
    glazed = false,
    /** The real page comes out from behind their last picture before its glass is drawn. */
    flat = false;
  /** The glass is seen from here on. */
  const lift = (): void => {
    eye.disconnect();
    veil?.remove();
  };
  const leave = (desk?: Element | null): void => {
    if (frame.over) return;
    frame.over = true;
    earlyTap = null;
    for (const what of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) removeEventListener(what, onPointer, true);
    clearTimeout(soon);
    if (!flat) lift();
    // Their last picture goes box by box.
    if (!frame.stays?.(desk)) host.remove();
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
      desk = root?.querySelector(frame.real);
    if (!root?.firstElementChild) return;
    if (frame.over) {
      if (!desk) return lift();
    } else if (!desk || frame.touched || (room < 0 ? whole(desk) : inRoom() !== room)) return leave(desk);
    // In front of the page it is never for long.
    if (!frame.over) soon ??= setTimeout(() => leave(desk), WHOLE_MS[frame.shown ? 'desk' : is]);
    // The question to a visitor on the phone comes a moment after the rest of the page. Without one that page has all of this frame at once.
    if (room < 0 || (is === 'phone' && shade.querySelector('strong') && !root.querySelector('.ft-visitor'))) return;
    // An empty canvas would be black, and until the chip is done the page's next picture waits for it, also behind their last one.
    if (!veil) host.append((veil = h('style', '', '.pool{visibility:hidden}')));
    if (frame.shown && !flat) {
      // Their figures don't wait for the chip: they come on cards as flat as those of the picture, and the glass follows once it is drawn.
      flat = true;
      veil.append(FLAT);
      document.head.append(veil);
      setTimeout(lift, WHOLE_MS[is]);
      leave(desk);
    } else if (!frame.over && !host.matches('.behind')) {
      // The app's own words stand before its glass does: so long its cards are these, behind the words.
      host.classList.add('behind');
      host.style.zIndex = '0';
      veil.append('body,.ph,.ph .scene{background:none!important}');
    }
    // The phone's cards have an edge of their own, and Home's where no chip draws one. Two over each other would be brighter for that moment.
    // This hears of its own classes too, so it says that once.
    if (!host.matches('.edged') && (is === 'phone' || root.querySelector('[data-css-rim]'))) host.classList.add('edged');
    const glass = glassOf(root);
    if (glass && !glazed) drawn(glass, () => (flat ? lift() : leave(desk)));
    glazed ||= !!glass;
  });
  eye.observe(page, { childList: true, subtree: true, ...(room < 0 ? {} : { attributeFilter: ['width', 'class', 'data-css-rim'] }) });
  if (asked) asked.tell = frame.tell;
  return !known;
}
