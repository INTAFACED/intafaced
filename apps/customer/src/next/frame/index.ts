/**
 * The rest of the desk's frame (`first.ts`): the boxes of somebody who set out a desk of their own, and every word. It is one of the desk's own files and
 * shares its sums with it (`ui/desk/boxes/`), so both put every box on the same pixel. It also keeps where the boxes stand, for the first picture of the
 * next visit.
 */
import { beginsOn, comesTo, type Desk, type Desks, deskAt, desksOn, kinds, knows, read } from '../ui/desk/boxes/desks';
import { groups, stand } from '../ui/desk/boxes/layout';
import type { Frame, Who } from './frame';
import { h } from './h';
import { bar, foot, inBox, type Known, TIMES } from './words';

/** What the address says is written here only when it looks like a market. */
const market = (): string => {
  const said = new URLSearchParams(location.search).get('symbol') ?? '';
  return /^[A-Z\d]{1,10}(-[A-Z]{1,6})?$/.test(said) ? said : 'BTC-PERP';
};

export default function dress(frame: Frame): void {
  const { shade, search } = frame,
    own = (who: Who, name: string): unknown => {
      try {
        return JSON.parse(frame.own(who, name) ?? 'null');
      } catch {
        return null;
      }
    };
  /** The desk this person comes back to, or the one everybody begins on: what `Bench` (`boxes/Boxes.tsx`) and its store open. */
  const deskOf = (who: Who, w: number): Desks => {
    const raw = own(who, 'desk:boxes'),
      { desks } = read(raw, kinds, { layouts: own(who, 'desk:my-layouts') }),
      film = frame.film(),
      on = film ?? beginsOn(w);
    return (frame.own(who, 'desk:boxes') === null || film !== null) && desks.all.some((one) => one.id === on)
      ? { ...desks, on }
      : comesTo(raw, desks, w, kinds);
  };
  const timesOf = (who: Who): readonly string[] => {
    const mine = own(who, 'desk:chart-favourites');
    return Array.isArray(mine) && mine.every((one) => typeof one === 'string' && /^\d{1,3}[mhdwM]$/.test(one)) ? mine : TIMES;
  };
  const boxesOf = (desk: Desk, w: number, h: number) => {
    const rects = stand(desk.tree, { x: 0, y: 0, w, h }, knows(desk.boxes, kinds)).groups;
    return groups(desk.tree).map((g) => [g, rects.get(g.g)!] as const);
  };
  let dressed = false,
    stands: Known | undefined;
  const draw = (): void => {
    if (frame.shown) return;
    const { who } = frame,
      { summit, main, measure } = frame.room(),
      area = measure(),
      film = frame.film();
    if (!area.w || !area.h) return;
    const desks = deskOf(who, area.w),
      desk = deskAt(desksOn(desks), area.w, area.h, kinds),
      all: Known = { desks, desk, who: frame.said ? who : undefined, market: market(), times: timesOf(who), search };
    stands = all;
    if (dressed) {
      summit.querySelector('.topbar')!.replaceWith(bar(all, film, area.w >= 3000));
      summit.querySelector('.foot')!.replaceWith(foot(all));
    }
    if (who === undefined) return;
    for (const [g, rect] of boxesOf(desk, area.w, area.h)) {
      const box = h('div', { class: 'box', 'data-box': g.on }, h('div', 'boxHost', dressed ? inBox(g, all, rect) : h('div', 'panel')));
      frame.place(box, rect);
      main.append(box);
    }
    // Tabs that have no room stand behind a number there.
    for (const row of main.querySelectorAll('.boxTabs')) {
      const others = [...row.querySelectorAll<HTMLElement>('button:not(.active)')];
      while (row.scrollWidth > row.clientWidth + 1 && others.length) others.pop()!.hidden = true;
    }
  };
  frame.begin();
  // The first picture had no place for the boxes of a desk that changed since.
  if (!frame.over && !frame.stands) draw();
  const resized = (): void => {
    if (frame.over) removeEventListener('resize', resized);
    else if (frame.drawn !== frame.size()) draw();
  };
  addEventListener('resize', resized);
  addEventListener('pagehide', () => {
    const { who, area } = frame;
    // The places are those of a window of this size, and nobody's as long as nobody knows whose they are.
    if (who === undefined || !area.w || frame.drawn !== frame.size()) return;
    const boxes = boxesOf(deskAt(desksOn(deskOf(who, area.w)), area.w, area.h, kinds), area.w, area.h).map(([, { x, y, w, h }]) => [
      x,
      y,
      w,
      h,
    ]);
    try {
      localStorage.setItem(
        `intafaced.next.${who ?? 'visitor'}.desk:stood`,
        JSON.stringify({ sign: `${frame.rest} ${frame.sign(who)}`, area, boxes }),
      );
    } catch {
      // the next visit draws them a moment later
    }
  });

  frame.told = (same) => {
    if ((same && !dressed) || frame.shown) return;
    const { who } = frame;
    // The desk of somebody who was expected already stands as it will. Only their bar may say more now.
    if (same && who !== null && stands)
      shade.querySelector('.topbar')!.replaceWith(bar({ ...stands, who }, frame.film(), frame.area.w >= 3000));
    else draw();
  };
  void frame.come
    // Whatever already waits for its turn goes first: the question who this is, and the start of the app.
    .then(() => new Promise((go) => setTimeout(go)))
    .then(() => new Promise<void>((go) => frame.spare(go)))
    .then(
      () => {
        if (frame.over || frame.shown) return;
        keysOf(frame.links);
        dressed = true;
        shade.querySelector('style')?.remove();
        draw();
        performance.mark(`${shade.host.id}-words`);
      },
      () => undefined,
    );
}

/** The signs on the keys are this computer's own letters. A sheet in a shadow tree brings none, so the page gets them from it. */
function keysOf(links: Frame['links']): void {
  for (const { sheet } of links)
    for (const rule of sheet?.cssRules ?? [])
      if (rule instanceof CSSFontFaceRule) {
        const is = (name: string): string => rule.style.getPropertyValue(name);
        if (is('font-family').replace(/["']/g, '') !== 'Keys') continue;
        document.fonts.add(new FontFace('Keys', is('src'), { weight: is('font-weight'), unicodeRange: is('unicode-range') }));
      }
}
