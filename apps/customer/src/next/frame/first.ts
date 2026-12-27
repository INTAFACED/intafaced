/**
 * The desk before any file of the app is here. This is a part of the head script (`app/boot.ts`), so the bar, the boxes and the foot are in the page's first
 * picture, each where the real one will stand. Every page loads that script, so what stands here is short: the desk everybody begins on (`begins.ts`), or
 * the places where the boxes of this person stood last. All the rest, and the words, come with the desk's own files (`index.ts`). It goes in the very
 * moment the real desk is whole.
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

interface Given {
  /** The desk's own sheets, in the order in which the app loads them. */
  sheets: readonly string[];
  /** The file with the desk's letters. */
  letters?: string | undefined;
  /** The file with the rest of the frame. */
  rest?: string | undefined;
  /** Whoever the head script asked. It tells who this is as soon as the server has said so. */
  asked: Told | undefined;
}
/** A real desk that isn't whole after this long is seen as it is. */
const WHOLE_MS = 600;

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
/** Whether everything that stands in a real desk has come. Its parts may follow it by a moment. */
const whole = (desk: Element): boolean => !desk.querySelector('.box:not([hidden]) > .boxHost > .pending');

export default function first({ sheets, letters, rest, asked }: Given): void {
  const page = document.documentElement,
    host = h('div', { id: FRAME, 'aria-hidden': 'true', inert: 'inert' }),
    shade = host.attachShadow({ mode: 'open' }),
    links = sheets.map((href) => h('link', { rel: 'stylesheet', crossorigin: 'anonymous', href }) as HTMLLinkElement),
    come: Promise<unknown>[] = links.map((link) => new Promise((here, gone) => ((link.onload = here), (link.onerror = gone))));
  sizeAhead('desk');
  host.style.cssText = 'position:fixed;inset:0;z-index:1;pointer-events:none';
  shade.append(...links, h('style', '', sheet));
  page.append(host);
  // A word that needs the letters, though nobody sees it, brings them with the first drawing and ahead of the app's scripts. A hint waits behind those, and
  // for a hint or a `load()` Chrome holds back the page's first picture, up to 100 ms.
  const word = h('i', { style: 'position:absolute;visibility:hidden;font:12px Inter' }, 'a');
  if (letters) {
    const inter = new FontFace('Inter', `url(${letters})`, { weight: '100 900' });
    document.fonts.add(inter);
    come.push(inter.loaded.then(() => word.remove()));
  }

  let begun = false;
  const frame: Frame = {
    who: likely(),
    said: false,
    over: false,
    stands: false,
    begin() {
      if (begun || frame.over) return;
      draw();
      if (letters) shade.append(word);
      performance.mark(FRAME);
    },
    search: [cap('mod'), keys('mod K')],
    shade,
    links,
    come: Promise.all(come),
    own,
    film,
    place,
    area: { w: 0, h: 0 },
    size: () => `${innerWidth} ${innerHeight} ${sharpOf()}`,
    sign(who) {
      let n = 0;
      for (const c of `${own(who, 'desk:boxes')} ${own(who, 'desk:my-layouts')}`) n = (n * 31 + c.charCodeAt(0)) | 0;
      return [frame.size(), film(), rest, n].join(' ');
    },
    room() {
      const sharp = sharpOf(),
        main = h('main', 'desk boxes'),
        // The room between the bar and the foot is known once they stand.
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
      frame.area = { w: main.clientWidth, h: main.clientHeight };
      return { summit, main };
    },
  };
  frame.come.catch(() => undefined);
  const draw = (): void => {
    begun = true;
    const { who } = frame,
      { main } = frame.room(),
      { area } = frame;
    frame.stands = false;
    if (who === undefined || !area.w || !area.h) return;
    let boxes: number[][] = [];
    try {
      const last = JSON.parse(own(who, 'desk:stood') ?? 'null') as { sign: string; boxes: number[][] } | null;
      if (last?.sign === frame.sign(who)) boxes = last.boxes;
    } catch {
      // unreadable: as if none stood here
    }
    if (!boxes.length && [film(), own(who, 'desk:boxes'), own(who, 'desk:my-layouts')].every((one) => one === null))
      boxes = begins(area.w, area.h);
    for (const [x, y, w, tall] of boxes as [number, number, number, number][]) {
      const box = h('div', 'box', h('div', 'boxHost', h('div', 'panel')));
      place(box, { x, y, w, h: tall });
      main.append(box);
    }
    frame.stands = boxes.length > 0;
  };
  window.__ifcFrame = frame;
  // Right before the page's first picture is painted. Until then the head script is out of the way, and the question who this is leaves first.
  requestAnimationFrame(frame.begin);
  if (rest) document.head.append(h('script', { type: 'module', crossorigin: 'anonymous', src: rest }));

  let soon: ReturnType<typeof setTimeout> | undefined;
  const leave = (): void => {
    if (frame.over) return;
    frame.over = true;
    clearTimeout(soon);
    eye.disconnect();
    host.remove();
    performance.mark(`${FRAME}-over`);
  };
  // It is told of every drawing before anybody sees it, so between this and the real desk there is no picture without either.
  const eye = new MutationObserver(() => {
    const root = document.getElementById('root'),
      desk = root?.querySelector('.summit');
    if (!root?.firstElementChild) return;
    if (!desk || whole(desk)) leave();
    else soon ??= setTimeout(leave, WHOLE_MS);
  });
  eye.observe(page, { childList: true, subtree: true });
  if (asked)
    asked.tell = (userId) => {
      const same = frame.who === userId;
      frame.who = userId;
      frame.said = true;
      if (frame.over) return;
      if (frame.told) frame.told(same);
      else if (!same && begun) draw();
    };
}
