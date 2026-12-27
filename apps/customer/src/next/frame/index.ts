/**
 * The desk before any file of the app is here. It is a part of the head script (`app/boot.ts`), so the bar, the boxes and the foot are in the page's
 * first picture, each where the real one will stand: they come from the same sums (`boxes/`), at the same size of the page. Their words follow once the
 * desk's own sheets and letters are here, and all of it goes in the very moment the real desk is whole.
 *
 * It holds no figure, nothing to press, and of a person only how their boxes stand. It lies in a shadow tree, so nothing that looks for a box of
 * the desk ever finds one here.
 */
import { FRAME } from '../base/first-picture';
import { sharpOf, sizeAhead } from '../base/size';
import { BEGINS, HERE } from '../enter/seat-keys';
import { type Desk, type Desks, deskAt, desksOn, kinds, knows, read } from '../ui/desk/boxes/desks';
import { place } from '../ui/desk/boxes/hand';
import { groups, stand } from '../ui/desk/boxes/layout';
import { FAVOURITES } from '../ui/desk/chart/steps';
import sheet from './frame.css?inline';
import { h } from './h';
import { bar, foot, inBox, type Known, type Who } from './words';

interface Given {
  /** The desk's own sheets, in the order in which the app loads them. */
  sheets: readonly string[];
  /** The file with the desk's letters. */
  letters?: string | undefined;
  /** Whoever the head script asked. It tells who this is as soon as the server has said so. */
  asked: { tell?: (userId: string | null) => void } | undefined;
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
const own = (who: Who, name: string): unknown => {
  try {
    return JSON.parse(kept(() => localStorage, `intafaced.next.${who ?? 'visitor'}.${name}`) ?? 'null');
  } catch {
    return null;
  }
};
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
/** The desk this person comes back to, or the one everybody begins on: what `Bench` (`boxes/Boxes.tsx`) and its store open. */
function deskOf(who: Who, film: string | null): Desks {
  const raw = own(who, 'desk:boxes'),
    { desks } = read(raw, kinds, { layouts: own(who, 'desk:my-layouts') }),
    on = film ?? 'open';
  return (raw === null || kept(() => sessionStorage, HERE) !== null) && desks.all.some((one) => one.id === on) ? { ...desks, on } : desks;
}
const timesOf = (who: Who): readonly string[] => {
  const mine = own(who, 'desk:chart-favourites');
  return Array.isArray(mine) && mine.every((one) => typeof one === 'string' && /^\d{1,3}[mhdwM]$/.test(one)) ? mine : FAVOURITES;
};
/** What the address says is written here only when it looks like a market. */
const market = (): string => {
  const said = new URLSearchParams(location.search).get('symbol') ?? '';
  return /^[A-Z\d]{1,10}(-[A-Z]{1,6})?$/.test(said) ? said : 'BTC-PERP';
};

/** Whether everything that stands in a real desk has come. Its parts may follow it by a moment. */
const whole = (desk: Element): boolean => !desk.querySelector('.box:not([hidden]) > .boxHost > .pending');

export default function frame({ sheets, letters, asked }: Given): void {
  const page = document.documentElement,
    film = kept(() => sessionStorage, HERE) ?? kept(() => localStorage, BEGINS);
  sizeAhead('desk');
  const host = h('div', { id: FRAME, 'aria-hidden': 'true', inert: 'inert' }),
    shade = host.attachShadow({ mode: 'open' }),
    plain = h('style', '', sheet);
  host.style.cssText = 'position:fixed;inset:0;z-index:1;pointer-events:none';
  let who = likely(),
    said = false,
    dressed = false,
    stood = '',
    stands: Known | undefined,
    summit = h('div');
  const draw = (): void => {
    const sharp = sharpOf(),
      main = h('main', 'desk boxes'),
      desks = deskOf(who, film),
      known = said ? who : undefined;
    stood = `${innerWidth} ${innerHeight} ${sharp}`;
    const next = h('div', { class: 'summit', 'data-finish': '1', 'data-asleep': 'true' });
    next.style.setProperty('--px', `${1 / sharp}px`);
    next.style.setProperty('--one', `${Math.max(1, Math.round(sharp)) / sharp}px`);
    // The room between the bar and the foot is known once they stand.
    next.append(h('div', 'workArea', h('header', 'topbar'), main, h('footer', 'foot')));
    if (summit.isConnected) summit.replaceWith(next);
    else shade.append(next);
    summit = next;
    const area = { w: main.clientWidth, h: main.clientHeight };
    if (!area.w || !area.h) return;
    const desk: Desk = deskAt(desksOn(desks), area.w, area.h, kinds),
      all: Known = { desks, desk, who: known, market: market(), times: timesOf(who) };
    stands = all;
    if (dressed) {
      next.querySelector('.topbar')!.replaceWith(bar(all, film));
      next.querySelector('.foot')!.replaceWith(foot());
    }
    if (who === undefined) return;
    const rects = stand(desk.tree, { x: 0, y: 0, ...area }, knows(desk.boxes, kinds)).groups;
    for (const g of groups(desk.tree)) {
      const rect = rects.get(g.g)!,
        box = h('div', { class: 'box', 'data-box': g.on }, h('div', 'boxHost', dressed ? inBox(g, all, rect) : h('div', 'panel')));
      place(box, rect);
      main.append(box);
    }
    // Tabs that have no room stand behind a number there.
    for (const row of main.querySelectorAll('.boxTabs')) {
      const others = [...row.querySelectorAll<HTMLElement>('button:not(.active)')];
      while (row.scrollWidth > row.clientWidth + 1 && others.length) others.pop()!.hidden = true;
    }
  };

  shade.append(plain);
  page.append(host);
  const come = words(shade, sheets, letters);
  draw();
  performance.mark(FRAME);

  let over = false,
    soon: ReturnType<typeof setTimeout> | undefined;
  const leave = (): void => {
    if (over) return;
    over = true;
    clearTimeout(soon);
    eye.disconnect();
    removeEventListener('resize', resized);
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
  const resized = (): void => {
    if (stood !== `${innerWidth} ${innerHeight} ${sharpOf()}`) draw();
  };
  addEventListener('resize', resized);

  if (asked)
    asked.tell = (userId) => {
      const same = who === userId;
      who = userId;
      said = true;
      if (over || (same && !dressed)) return;
      // The desk of somebody who was expected already stands as it will. Only their bar may say more now.
      if (same && who !== null && stands) summit.querySelector('.topbar')!.replaceWith(bar({ ...stands, who }, film));
      else draw();
    };
  void come.then(
    () => {
      if (over) return;
      dressed = true;
      plain.remove();
      draw();
      performance.mark(`${FRAME}-words`);
    },
    () => undefined,
  );
}

/** Brings the desk's own sheets and letters. */
async function words(shade: ShadowRoot, sheets: readonly string[], letters: string | undefined): Promise<void> {
  const links = sheets.map((href) => h('link', { rel: 'stylesheet', crossorigin: 'anonymous', href }) as HTMLLinkElement),
    come: Promise<unknown>[] = links.map((link) => new Promise((here, gone) => ((link.onload = here), (link.onerror = gone))));
  shade.prepend(...links);
  if (letters) {
    // A word that needs them, though nobody sees it, brings them with the first drawing and ahead of the app's scripts. A hint waits behind those, and
    // for a hint or a `load()` Chrome holds back the page's first picture, up to 100 ms.
    const inter = new FontFace('Inter', `url(${letters})`, { weight: '100 900' }),
      word = h('i', { style: 'position:absolute;visibility:hidden;font:12px Inter' }, 'a');
    document.fonts.add(inter);
    shade.append(word);
    come.push(inter.loaded.then(() => word.remove()));
  }
  await Promise.all(come);
  // Whatever already waits for its turn goes first: the question who this is, and the start of the app.
  await new Promise((go) => setTimeout(go));
  // The signs on the keys are this computer's own letters. A sheet in a shadow tree brings none, so the page gets them from it.
  for (const { sheet } of links)
    for (const rule of sheet?.cssRules ?? [])
      if (rule instanceof CSSFontFaceRule) {
        const is = (name: string): string => rule.style.getPropertyValue(name);
        if (is('font-family').replace(/["']/g, '') !== 'Keys') continue;
        document.fonts.add(new FontFace('Keys', is('src'), { weight: is('font-weight'), unicodeRange: is('unicode-range') }));
      }
}
