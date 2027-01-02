// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FIRST_DESK } from '../base/around-desk';
import { FRAME } from '../base/first-picture';
import { BEGINS } from '../enter/seat-keys';
import { type Desks, deskAt, first as desks, kinds, knows, save, type Width } from '../ui/desk/boxes/desks';
import { groups, pull, stand } from '../ui/desk/boxes/layout';
import { Store } from '../ui/desk/boxes/store';
import { begins } from './begins';
import first from './first';
import dress from './index';
import { TIMES } from './words';
import { FAVOURITES } from '../ui/desk/chart/steps';

const ANN = '0f6c1c5e-0000-4000-8000-00000000000a',
  BOB = '0f6c1c5e-0000-4000-8000-00000000000b';
let area = { w: 1821, h: 807 };

const shade = () => document.getElementById(FRAME)?.shadowRoot ?? null;
const edges = (box: HTMLElement) => ['left', 'top', 'width', 'height'].map((side) => parseFloat(box.style.getPropertyValue(side)));
const all = () => [...(shade()?.querySelectorAll<HTMLElement>('.box') ?? [])];
/** Each box as it stands: its first tab and its four edges. */
const boxes = () => Object.fromEntries(all().map((box) => [box.dataset['box'], edges(box)]));
/** The first picture has no names yet. */
const places = () => all().map(edges);
const answer = <T>(value: T) => ({ read: () => ({ is: 'known' as const, value, at: 0 }), watch: () => () => {}, set: () => {} });
/** The same by the desk itself, with what this person kept. */
const real = (kept: unknown = null, on = 'open') => {
  const store = new Store(kinds, answer(kept), undefined, () => [], undefined, on, area),
    { desk } = store.read();
  return Object.fromEntries(
    groups(desk.tree).map((g) => {
      const { x, y, w, h } = stand(desk.tree, { x: 0, y: 0, ...area }, store.know).groups.get(g.g)!;
      return [g.on, [x, y, w, h]];
    }),
  );
};
/** A desk whose first edge somebody pulled, so that it is nobody else's. */
const pulled = (by: number, on = 'trading'): Desks => {
  const store = new Store(kinds, answer(null), undefined, () => [], undefined, on, area),
    { desks, desk, width } = store.read(),
    edge = stand(desk.tree, store.rect, store.know).edges.find((one) => one.dir === 'row')!;
  return save(desks, width as Width, { ...desk, tree: pull(desk.tree, edge.path, edge.i, by, store.rect, store.know) });
};
const keep = (who: string, desks: Desks) => localStorage.setItem(`intafaced.next.${who}.desk:boxes`, JSON.stringify(desks));
const signedInLast = (who: string) => localStorage.setItem(`intafaced.next.${who}.last-seen`, '{}');
/** Only the last page goes: a test opens several in one window. */
const goes: EventListener[] = [];
const listen = window.addEventListener.bind(window);
vi.spyOn(window, 'addEventListener').mockImplementation((what: string, tell: unknown, how?: unknown) =>
  what === 'pagehide' ? void goes.push(tell as EventListener) : listen(what, tell as EventListener, how as AddEventListenerOptions),
);
/** The first picture alone, as it stands before any file of the desk is here. */
const early = () => {
  const asked: { tell?: (userId: string | null) => void } = {};
  goes.length = 0;
  first({ sheets: [], asked });
  return asked;
};
const open = () => {
  const asked = early();
  dress(window.__ifcFrame!);
  return asked;
};
const close = () => {
  goes[0]?.(new Event('pagehide'));
  document.getElementById(FRAME)?.remove();
};

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (draw: () => void) => draw());
  area = { w: 1821, h: 807 };
  vi.stubGlobal('devicePixelRatio', 1);
  for (const [name, side] of [
    ['clientWidth', 'w'],
    ['clientHeight', 'h'],
  ] as const)
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => area[side] });
  Object.assign(document, { fonts: { add: vi.fn(), ready: Promise.resolve() } });
  document.body.innerHTML = '<div id="root"></div>';
  // On a first visit the app's own files are still on their way.
  document.head.innerHTML = '<link rel="modulepreload" href="https://x.test/start.js">';
  localStorage.clear();
  sessionStorage.clear();
});
afterEach(() => {
  document.getElementById(FRAME)?.remove();
  document.documentElement.removeAttribute('style');
  vi.unstubAllGlobals();
});

// Catches: two different desks after one another, because the frame counts with other sums, sizes or kinds of boxes than the desk does.
it.each([
  [1052, 700],
  [1263, 842],
  [1821, 807],
  [2242, 1228],
  [2990, 1200],
])('every box stands where the desk of %i x %i puts it, to the pixel', (w, h) => {
  // At size 1 of the page a pixel of ours is one of the screen.
  localStorage.setItem('intafaced.next.size.desk.plain', '1');
  area = { w, h };
  early();
  const at = places();
  if (w > 1250) expect(at).toEqual(Object.values(real()));
  else expect(at).toEqual([]);
  close();
  open();
  expect(places()).toEqual(Object.values(real()));
  expect(places().length).toBeGreaterThan(3);
});

// Catches: a box that moves when the desk comes, because its short sums (`begins.ts`) say something else than the desk's own ones in a window of some size.
it('puts the boxes of the first desk where the desk has them, in windows of every size', () => {
  const open = desks().all.find((one) => one.id === 'open')!,
    off: string[] = [];
  let same = 0;
  // From 3000 on everybody begins on another desk, which the next test holds.
  for (let w = 1020; w < 3000; w += 17)
    for (let h = 420; h < 1700; h += 37) {
      const ours = begins(w, h);
      // Too small for all of its boxes: the desk leaves some out, and the first picture has none.
      if (!ours.length) continue;
      const { tree, boxes } = deskAt(open, w, h, kinds),
        at = stand(tree, { x: 0, y: 0, w, h }, knows(boxes, kinds)).groups,
        real = groups(tree).map((g) => [at.get(g.g)!.x, at.get(g.g)!.y, at.get(g.g)!.w, at.get(g.g)!.h]);
      if (JSON.stringify(ours) === JSON.stringify(real)) same++;
      else off.push(`${w} x ${h}`);
    }
  expect(off).toEqual([]);
  expect(same).toBeGreaterThan(2_000);
  for (const [w, h] of [
    [1821, 807],
    [2242, 1228],
    [2278, 1000],
  ] as const)
    expect(begins(w, h).length).toBeGreaterThan(8);
});

// Catches: an ultrawide whose first picture shows another desk than the one that then stands there, on a first visit, after Skip and in the next one.
it.each([
  [6087, 1652],
  [5112, 1378],
  [3432, 1378],
  [3040, 1200],
])('draws the Pro desk for somebody new at %i × %i, before the desk is here', (w, h) => {
  area = { w, h };
  localStorage.setItem('intafaced.next.size.desk.plain', '1');
  for (const kept of [null, FIRST_DESK]) {
    if (kept) keep('visitor', kept as never);
    early();
    expect(places()).toEqual([]);
    close();
    open();
    expect(boxes()).toEqual(real(null, 'pro'));
    close();
    early();
    expect(places()).toEqual(Object.values(real(null, 'pro')));
    document.getElementById(FRAME)!.remove();
  }
});

// Catches: a second drawing over the words when the desk's files are here before the page's first picture, and an empty desk for whoever has it in the background.
it('is drawn once, by whoever comes first', () => {
  const later: (() => void)[] = [];
  vi.stubGlobal('requestAnimationFrame', (draw: () => void) => later.push(draw));
  open();
  const stood = shade()!.querySelector('.summit');
  expect(places().length).toBeGreaterThan(8);
  later[0]!();
  expect(shade()!.querySelector('.summit')).toBe(stood);
});

// Catches: the boxes of the desk as it was before somebody changed it, or in a window of another size, or on the way to the film's desk.
it('has a desk of their own in the first picture from the second visit on, and never an old one', () => {
  localStorage.setItem('intafaced.next.size.desk.plain', '1');
  keep('visitor', pulled(40));
  early();
  expect(places()).toEqual([]);
  dress(window.__ifcFrame!);
  expect(places()).toEqual(Object.values(real(pulled(40))));
  close();
  early();
  expect(places()).toEqual(Object.values(real(pulled(40))));
  document.getElementById(FRAME)!.remove();

  keep('visitor', pulled(60));
  early();
  expect(places()).toEqual([]);
  close();
  open();
  close();
  vi.stubGlobal('innerWidth', innerWidth + 200);
  early();
  expect(places()).toEqual([]);
  document.getElementById(FRAME)!.remove();
  localStorage.setItem(BEGINS, 'flow');
  early();
  expect(places()).toEqual([]);
});

// Catches: a first picture in other colours than the desk's, and other times above the charts.
it('has the colours of the desk and its times', () => {
  const css = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8').replace(/\s|0(?=\.\d)/g, ''),
    tokens = css('../ui/desk/look/tokens.css');
  for (const name of ['scene', 'wash', 'rim', 'corner']) {
    const value = new RegExp(`--${name}:([^;]+);`).exec(tokens)![1]!;
    expect(css('./frame.css'), name).toContain(`:${value};`);
  }
  expect(TIMES).toEqual(FAVOURITES);
});

// Catches: the same letters under two ranges of weights, which the browser takes for two faces and may fetch twice.
it('has the letters of the desk in the same weights', () => {
  const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
  expect(/FontFace\('Inter'.*weight: '([\d ]+)'/.exec(read('./first.ts'))![1]).toBe(
    /font-family: Inter;[^}]*font-weight: ([\d ]+);/.exec(read('../base/fonts.css'))![1],
  );
});

// Catches: the frame of a ready desk that jumps to the person's own a moment later, and the film's desk that one of theirs replaces.
it('stands as the desk somebody comes back to', () => {
  localStorage.setItem('intafaced.next.size.desk.plain', '1');
  keep('visitor', pulled(40));
  open();
  expect(boxes()).toEqual(real(pulled(40)));
  expect(boxes()).not.toEqual(real(null, 'trading'));
  document.getElementById(FRAME)!.remove();

  localStorage.removeItem('intafaced.next.visitor.desk:boxes');
  localStorage.setItem(BEGINS, 'flow');
  open();
  expect(boxes()).toEqual(real(null, 'flow'));
});

// Catches: Ann's desk under Bob's name, or a name that Ann gave a desk of hers before the server has said that it is Ann.
it('shows how a person set up their desk, and says its name only to them', async () => {
  localStorage.setItem('intafaced.next.size.desk.plain', '1');
  const hers = pulled(40),
    named = {
      ...hers,
      on: 'mine',
      all: [...hers.all, { ...hers.all.find((one) => one.id === 'trading')!, id: 'mine', name: 'Rent money', made: null }],
    };
  keep(ANN, named);
  keep(BOB, pulled(-20));
  signedInLast(ANN);
  const asked = open();
  await vi.waitFor(() => expect(shade()!.textContent).toContain('Markets'));
  expect(boxes()).toEqual(real(named));
  expect(shade()!.textContent).not.toContain('Rent');
  asked.tell!(BOB);
  expect(boxes()).toEqual(real(pulled(-20)));
  expect(shade()!.textContent).not.toContain('Rent');
  asked.tell!(ANN);
  expect(shade()!.textContent).toContain('Rent money');
  asked.tell!(null);
  expect(boxes()).toEqual(real());
  expect(shade()!.textContent).not.toContain('Rent');
  expect(shade()!.textContent).toContain('Create an account');
});

// Catches: a visitor's frame without a way to sign in, because its words were there before the server's answer; and one that is drawn again while the desk
// waits for the machine, because the app says once more what the page itself has heard (`features/session/page-session.ts`).
it('says that nobody is signed in once the server has said so, and not before', async () => {
  const asked = open();
  await vi.waitFor(() => expect(shade()!.textContent).toContain('Markets'));
  expect(shade()!.textContent).not.toContain('Sign in');
  asked.tell!(null);
  expect(shade()!.querySelector('.topbar')!.textContent).toContain('Sign in');
  expect(shade()!.querySelector('.wallet')!.textContent).toContain('Create an account');
  const drawn = shade()!.querySelector('.topbar');
  window.__ifcFrame!.tell(null);
  expect(shade()!.querySelector('.topbar')).toBe(drawn);
});

// Catches: somebody who opens the desk every day and pays for what only a first visit needs, a page without words because their files are gone from the
// browser's cache, and places that nobody keeps for the visit after.
it('draws the boxes alone where this version has stood before, and more only when the desk does not come', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
  const idle: (() => void)[] = [];
  vi.stubGlobal('requestIdleCallback', (go: () => void) => idle.push(go));
  vi.stubGlobal(
    'FontFace',
    class {
      loaded = Promise.resolve();
    },
  );
  let here: string[] = [];
  vi.spyOn(performance, 'getEntriesByName').mockImplementation((name) => (here.includes(name) ? [{} as PerformanceEntry] : []));
  const given = { sheets: ['/desk.css'], letters: '/inter.woff2', rest: '/rest.js', asked: {} },
    asksFor = () =>
      [...(shade()?.querySelectorAll('link') ?? []), ...document.head.querySelectorAll('script[src="/rest.js"]')].map(
        (one) => one.getAttribute('href') ?? one.getAttribute('src'),
      ),
    stand = async () => {
      document.getElementById('root')!.innerHTML = '<div class="summit"></div>';
      await Promise.resolve();
      await Promise.resolve();
      expect(shade()).toBeNull();
    },
    next = () => {
      document.getElementById('root')!.innerHTML = '';
      document.head.querySelectorAll('script').forEach((one) => one.remove());
      idle.length = 0;
    };
  // A first visit asks for all of it at once.
  expect(first({ ...given, version: 'one' })).toBe(true);
  expect(asksFor()).toEqual(['/desk.css', '/rest.js']);
  await stand();

  // The next one has its boxes and nothing more, and the places are kept for the one after when there is time.
  next();
  here = ['https://x.test/start.js'];
  expect(first({ ...given, version: 'one' })).toBe(false);
  expect(places().length).toBeGreaterThan(8);
  vi.advanceTimersByTime(600);
  expect(asksFor()).toEqual([]);
  await stand();
  idle.forEach((go) => go());
  expect(asksFor()).toEqual(['/rest.js']);

  // The desk waits for something else, as for a slow answer.
  next();
  first({ ...given, version: 'one' });
  vi.advanceTimersByTime(900);
  expect(asksFor()).toEqual([]);
  vi.advanceTimersByTime(200);
  expect(asksFor()).toEqual(['/desk.css', '/rest.js']);
  await stand();

  // Its files aren't in the cache any more.
  next();
  here = [];
  first({ ...given, version: 'one' });
  vi.advanceTimersByTime(300);
  expect(asksFor()).toEqual(['/desk.css', '/rest.js']);
  await stand();

  // Another version has other files. And a desk of their own that nobody has kept the places of needs the sums of the other half.
  next();
  expect(first({ ...given, version: 'two' })).toBe(true);
  await stand();
  next();
  keep('visitor', pulled(40));
  expect(first({ ...given, version: 'two' })).toBe(false);
  expect(asksFor()).toEqual(['/rest.js']);
  document.head.innerHTML = '';
  vi.useRealTimers();
});

// Catches: names that a slow machine draws while the desk waits for that very machine, and a desk without any as long as it is something else that it waits for.
it('writes the names where the desk is still a while away, and otherwise only when the page rests', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
  const clock = performance.now.bind(performance),
    now = vi.spyOn(performance, 'now'),
    names = () => shade()!.textContent!.includes('Markets');
  let late = 0;
  now.mockImplementation(() => clock() + late);
  // On a fast line the desk is there before anybody has read a name.
  open();
  await vi.advanceTimersByTimeAsync(100);
  expect(names()).toBe(false);
  document.getElementById(FRAME)!.remove();
  await vi.advanceTimersByTimeAsync(400);
  open();
  await vi.advanceTimersByTimeAsync(10);
  expect(names()).toBe(true);
  document.getElementById(FRAME)!.remove();

  vi.spyOn(performance, 'getEntriesByName').mockReturnValue([{} as PerformanceEntry]);
  open();
  // Every now and then the app has the machine for itself, and the clock is further on than it should be.
  for (let n = 0; n < 20; n++) {
    await vi.advanceTimersByTimeAsync(200);
    late += 90;
  }
  expect(names()).toBe(false);
  await vi.advanceTimersByTimeAsync(400);
  expect(names()).toBe(true);
  vi.mocked(performance.getEntriesByName).mockRestore();
  now.mockRestore();
  vi.useRealTimers();
});

// Catches: the desk of one of two people who both use this browser, shown to the other one.
it('puts no box anywhere while two people may be the one', () => {
  for (const who of [ANN, BOB]) {
    keep(who, pulled(40));
    signedInLast(who);
  }
  const asked = early();
  expect(places()).toEqual([]);
  dress(window.__ifcFrame!);
  expect(places()).toEqual([]);
  asked.tell!(ANN);
  expect(places().length).toBeGreaterThan(3);
});

// Catches: the places of Ann's boxes while Bob is signed in, because the desk's own files aren't here yet.
it('takes the boxes of whoever was expected away as soon as the server names somebody else', () => {
  localStorage.setItem('intafaced.next.size.desk.plain', '1');
  keep(ANN, pulled(40));
  signedInLast(ANN);
  open();
  close();
  const asked = early();
  expect(places()).toEqual(Object.values(real(pulled(40))));
  keep(BOB, pulled(-20));
  asked.tell!(BOB);
  expect(places()).toEqual([]);
  dress(window.__ifcFrame!);
  expect(places()).toEqual(Object.values(real(pulled(-20))));
});

// Catches: a price, an amount or a button before the desk is there, and words that a link brings along.
it('holds no figure and nothing to press', async () => {
  vi.stubGlobal('location', { ...location, search: '?symbol=<b>Call+us:+555' });
  const asked = open();
  asked.tell!(null);
  await vi.waitFor(() => expect(shade()!.textContent).toContain('Order book'));
  const host = document.getElementById(FRAME)!;
  expect(host.hasAttribute('inert')).toBe(true);
  expect(host.style.pointerEvents).toBe('none');
  const said = shade()!.querySelector('.summit')!.cloneNode(true) as Element;
  for (const time of said.querySelectorAll('.intervals, .ring, .watchrow.labels')) time.remove();
  expect(said.textContent!.replace('MA 20', '')).not.toMatch(/\d|[$%]/);
  expect(said.textContent).not.toMatch(/Call|555/);
});

// Catches: a picture without either between the frame and the desk, a frame that stays over the desk, and one that hides the door or a failure.
it('goes in the moment the desk is whole, and at once for anything else', async () => {
  const root = document.getElementById('root')!,
    desk = (inside: string) => `<div class="summit"><div class="box"><div class="boxHost">${inside}</div></div></div>`;
  open();
  root.innerHTML = desk('<div class="pending">…</div>');
  await Promise.resolve();
  expect(shade()).not.toBeNull();
  root.innerHTML = desk('<section class="panel"></section>');
  await Promise.resolve();
  await Promise.resolve();
  expect(shade()).toBeNull();

  root.innerHTML = '';
  open();
  root.innerHTML = '<main class="waiting">You are offline</main>';
  await Promise.resolve();
  await Promise.resolve();
  expect(shade()).toBeNull();
});
