// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Rolldown } from 'vite';
import { appChunks, bootScript } from './boot';

/** Something this browser keeps from an earlier visit. */
const BEEN_HERE = 'intafaced.next.candles';
beforeEach(() => localStorage.setItem(BEEN_HERE, '{}'));

const here = dirname(fileURLToPath(import.meta.url));
/** What each page of the app starts with. */
const both = (name: string) => [`/${name}.js`, `/${name}.css`, `/${name}.woff2`];
const FILES = { desk: both('desk'), home: both('home'), phone: both('phone'), door: both('door') };

const FRAME = 'var deskFrame = function (is) { return drawFrame(is); };';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
  Reflect.deleteProperty(globalThis, '__ifcAround');
  Reflect.deleteProperty(globalThis, '__ifcPublicAhead');
  document.head.querySelectorAll('link, script').forEach((one) => one.remove());
});

// Catches: anybody met by the tour who didn't ask for it, somebody new above all; whoever asked and gets another page's files, the computer's tour on a
// phone, or an empty desk before it; and a reload in the middle of it that throws them out.
it.each([
  ['somebody new', '/', '', 1440, {}, false, 'home'],
  ['somebody new', '/home', '', 1440, {}, false, 'home'],
  ['somebody new', '/trade/futures', '?utm_source=x', 1440, {}, false, 'desk'],
  ['somebody new on a phone', '/', '', 393, {}, false, 'phone'],
  ['somebody new on a phone, from the film', '/', '?from=film', 393, {}, false, 'phone'],
  ['somebody new on a phone with a link to a market', '/trade', '?symbol=ETH-PERP', 393, {}, false, 'phone'],
  ['somebody who has seen it on a phone', '/', '', 393, { kept: 'intafaced.next.around' }, false, 'phone'],
  ['somebody in the middle of it on a phone', '/trade', '', 393, { kept: 'intafaced.next.around', at: '2' }, true, 'phone'],
  ['somebody new with a link to a market', '/trade/futures', '?symbol=ETH-PERP', 1440, {}, false, 'desk'],
  ['somebody new at a coin', '/coin/BTC', '', 1440, {}, false, 'home'],
  ['somebody who was here', '/', '', 1440, { kept: BEEN_HERE }, false, 'home'],
  ['somebody who has seen it', '/', '', 1440, { kept: 'intafaced.next.around' }, false, 'home'],
  ['somebody whose link asks for it', '/', '?around', 1440, { kept: BEEN_HERE, at: '2' }, true, 'desk'],
  [
    'a returning ultrawide visitor opening the tour over Pro',
    '/trade/futures',
    '?try=desk&from=film&layout=pro&around',
    5120,
    { kept: BEEN_HERE },
    true,
    'desk',
  ],
  ['somebody whose link asks for it on a phone', '/', '?around', 393, { kept: BEEN_HERE, at: '2' }, true, 'phone'],
  ['somebody in the middle of it', '/trade/futures', '', 1440, { kept: 'intafaced.next.around', at: '2' }, true, 'desk'],
] as [string, string, string, number, { kept?: string; at?: string }, boolean, keyof typeof FILES][])(
  'the welcome, before any file is here: %s at %s%s in a window of %i',
  (_who, pathname, search, width, is, welcomed, own) => {
    localStorage.clear();
    document.documentElement.className = '';
    if (is.kept) localStorage.setItem(is.kept, 'seen');
    if (is.at) sessionStorage.setItem('intafaced.next.around.at', is.at);
    const draw = vi.fn(() => true);
    vi.stubGlobal('drawFrame', draw);
    vi.stubGlobal('navigator', { locks: { request: () => Promise.resolve() } });
    vi.stubGlobal('location', { pathname, search, hash: '' });
    vi.stubGlobal('screen', { width: 1440, height: 900 });
    vi.stubGlobal('innerWidth', width);
    new Function(bootScript(FILES, FRAME, [], undefined, undefined, ['/welcome.js'], '/welcome-phone.js'))();
    const comes = [...document.head.querySelectorAll('script')].map((one) => one.getAttribute('src'));
    // Only the desktop desk asks for the markets' lists ahead of its code, and never during the welcome.
    expect('begins' in Reflect.get(globalThis, '__ifcAsked')).toBe(!welcomed && own === 'desk');
    if (welcomed) expect(document.getElementById('film-held')).toBeNull();
    expect(comes).toEqual(welcomed ? [own === 'phone' ? '/welcome-phone.js' : '/welcome.js'] : []);
    // The film's link has its own first picture.
    expect(draw).toHaveBeenCalledTimes(welcomed || search.includes('from=film') ? 0 : 1);
    // The first thing they read is the welcome, not that something is opening.
    expect(document.documentElement.classList.contains('comes-new')).toBe(welcomed);
    const asked = [...document.head.querySelectorAll('link')].map((one) => one.getAttribute('href'));
    expect(asked).toEqual(expect.arrayContaining(both(own).slice(0, 2)));
  },
);

// Catches: everybody loading the Spanish file, and somebody whose browser speaks Spanish meeting an English welcome.
it.each([
  ['es', ['en-US'], true],
  [null, ['es-MX', 'en'], true],
  [null, ['en-US', 'es'], false],
  ['en', ['es-MX'], false],
])('asks for Spanish only where the app speaks it: chosen %s in a browser of %j', (kept, languages, asks) => {
  if (kept) localStorage.setItem('if.speech', kept);
  vi.stubGlobal('navigator', { languages, locks: { request: () => Promise.resolve() } });
  new Function(bootScript(FILES, '', [], undefined, undefined, [], undefined, '', ['/es.js', '/list.js']))();
  expect([...document.head.querySelectorAll('[src="/es.js"], [href="/list.js"]')]).toHaveLength(asks ? 2 : 0);
});

it('keeps the no-eval setting ahead of the app module', () => {
  expect(readFileSync(join(here, '../../index.html'), 'utf8')).toMatch(
    /<script src="\/assets\/no-eval-v1\.js"><\/script>\s*<script type="module"/,
  );
});

// Catches: a page whose own files come only after the server has said who this is, or the files of another one in their place. And a page
// that asks twice who is signed in: each answer ends the sign-in of the one before it.
it.each([
  ['/', 1440, 'home'],
  ['/home', 1440, 'home'],
  ['/coin/BTC', 1440, 'home'],
  ['/trade/futures', 1440, 'desk'],
  ['/trade/futures/', 1440, 'desk'],
  ['/login', 393, 'door'],
  ['/trade/futures', 393, 'phone'],
])('asks at once who this is and for everything that %s starts with in a window of %i', (pathname, width, own) => {
  const turns = vi.fn(() => Promise.resolve());
  vi.stubGlobal('navigator', { locks: { request: turns } });
  vi.stubGlobal('location', { pathname, search: '' });
  vi.stubGlobal('screen', { width: 1440, height: 900 });
  vi.stubGlobal('innerWidth', width);
  new Function(bootScript(FILES))();
  expect(turns).toHaveBeenCalledOnce();
  // only the desk's own questions go out ahead of its code (`shared/ahead.ts`)
  expect('begins' in Reflect.get(globalThis, '__ifcAsked')).toBe(own === 'desk');
  const hints = [...document.head.querySelectorAll('link')].map((one) => [one.rel, one.getAttribute('href'), one.getAttribute('as')]);
  expect(hints).toEqual([
    ['modulepreload', `/${own}.js`, null],
    ['preload', `/${own}.css`, 'style'],
    ['preload', `/${own}.woff2`, 'font'],
  ]);
});

// Catches: the desk's frame over another page, any frame over the door or over the film's last picture; a page without letters, or with letters that wait behind the
// app's scripts; and a frame that breaks and takes the page's files with it.
it.each([
  ['/trade/futures', '', 1440, 'desk', true],
  ['/trade/futures', '', 1440, 'desk', 'as somebody who has its files'],
  ['/trade/futures', '', 1440, 'desk', 'broken'],
  ['/trade/futures/', '?symbol=ETH-PERP', 1440, 'desk', true],
  ['/trade/futures', '?from=film&place=order', 1440, null, false],
  ['/', '', 393, 'phone', true],
  ['/', '', 1440, 'home', true],
  ['/', '', 1440, 'home', 'broken'],
  ['/login', '', 1440, null, false],
  ['/login', '', 393, null, false],
])('draws a page before its files are here: %s%s in a window of %i is %s, %s', (pathname, search, width, page, drawn) => {
  const draw = vi.fn(() => {
    if (drawn === 'broken') throw new Error(drawn);
    return drawn === true;
  });
  vi.stubGlobal('drawFrame', draw);
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('location', { pathname, search });
  vi.stubGlobal('screen', { width: 1440, height: 900 });
  vi.stubGlobal('innerWidth', width);
  const files = { ...FILES, desk: ['/rest.js', ...FILES.desk] };
  new Function(bootScript(files, FRAME, ['/start.css', '/desk.css'], '/rest.js'))();
  const desks = page === 'desk' ? { sheets: ['/start.css', '/desk.css'], rest: '/rest.js' } : { sheets: [] };
  expect(draw.mock.calls).toEqual(page ? [[{ page, letters: `/${page}.woff2`, ...desks }]] : []);
  const hints = [...document.head.querySelectorAll('link:not(#film-held)')].map((one) => one.getAttribute('href')!);
  // The frame asks for its other half itself, and for the letters when it says so.
  expect(hints).toHaveLength(drawn === true ? 2 : 3);
  expect(hints).not.toContain('/rest.js');
  expect(hints.some((one) => one.endsWith('.woff2'))).toBe(drawn !== true);
});

// Catches: Ctrl K on the first picture that the browser takes, letters after "Search" on the front page that nobody holds, and keys kept on a page
// without that search, or from the welcome, which has its own.
it.each([
  ['/trade/futures', '', 1440, [[false]]],
  ['/trade/perps', '?symbol=ETH-PERP', 1440, [[false]]],
  ['/trade/perps', '?from=film&place=search', 1440, [[true]]],
  ['/', '?from=film&place=search', 1440, [[true]]],
  ['/', '?from=film&place=order', 1440, [[false]]],
  ['/trade/futures', '?place=search', 1440, [[false]]],
  ['/', '?from=film&place=markets', 1440, []],
  ['/', '', 1440, [[false]]],
  ['/market', '', 1440, [[false]]],
  ['/login', '', 1440, []],
  ['/', '', 393, []],
  ['/trade/futures', '', 393, []],
  ['/trade/futures', '?around', 1440, []],
])('holds the keys for the search before the files of its page are here: %s%s in a window of %i', (pathname, search, width, calls) => {
  const holds = vi.fn();
  vi.stubGlobal('holdKeys', holds);
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('location', { pathname, search, hash: '' });
  vi.stubGlobal('screen', { width: 1440, height: 900 });
  vi.stubGlobal('innerWidth', width);
  const keys = 'var deskKeys = function (asks) { holdKeys(asks); };';
  new Function(bootScript(FILES, '', [], undefined, undefined, ['/welcome.js'], '/welcome-phone.js', keys))();
  expect(holds.mock.calls).toEqual(calls);
});

// Catches: a frame of Home that is seen a tenth of a second late, because the letters of its figures are asked for ahead of it; and figures without any.
it.each([true, false])("asks for a page's other letters right after its frame, where there is one: %s", (lettered) => {
  vi.useFakeTimers();
  let paint = () => {};
  vi.stubGlobal('requestAnimationFrame', (go: () => void) => (paint = go));
  vi.stubGlobal('drawFrame', () => lettered);
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('location', { pathname: '/home', search: '' });
  vi.stubGlobal('screen', { width: 1440, height: 900 });
  vi.stubGlobal('innerWidth', 1440);
  new Function(bootScript({ ...FILES, home: [...FILES.home, '/figures.woff2'] }, FRAME))();
  const hints = () => [...document.head.querySelectorAll('link[as=font]')].map((one) => one.getAttribute('href'));
  expect(hints()).toEqual(lettered ? [] : ['/home.woff2', '/figures.woff2']);
  paint();
  expect(hints()).toHaveLength(lettered ? 0 : 2);
  vi.advanceTimersByTime(1);
  expect(hints()).toContain('/figures.woff2');
  vi.useRealTimers();
});

// Catches: a desk drawn for whoever was here last, although the server has named somebody else or nobody, and one drawn for nobody because it didn't answer.
it.each([
  [200, 'ann', 'ann'],
  [401, undefined, null],
  [403, undefined, null],
  [503, undefined, undefined],
])('tells the frame whose page this is: an answer of %i with %s is %s', async (status, userId, told) => {
  vi.stubGlobal('navigator', { locks: { request: (_: string, turn: () => unknown) => Promise.resolve(turn()) } });
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(JSON.stringify({ result: { data: { userId } } }), { status })));
  vi.stubGlobal('location', { pathname: '/trade/futures', search: '' });
  vi.stubGlobal('innerWidth', 1440);
  const tell = vi.fn();
  vi.stubGlobal('drawFrame', ({ asked }: { asked: { tell?: typeof tell } }) => (asked.tell = tell));
  new Function(bootScript(FILES, FRAME))();
  if (told !== undefined) return vi.waitFor(() => expect(tell.mock.calls).toEqual([[told]]));
  for (let turn = 0; turn < 50; turn++) await Promise.resolve();
  expect(tell).not.toHaveBeenCalled();
});

// Catches: a dark or white page between the film's last picture and ours, one that waits for ever when our files don't come, a figure or a press while it waits,
// and a wait for anybody else. And the boxes of one desk that another one then replaces (#19090).
const KEPT = 'intafaced.next.visitor.desk:boxes';
const HERS = 'intafaced.next.0f6c.desk:boxes';
it.each<[string, string, number | null, string, { width?: number; signedIn?: boolean; kept?: string }?]>([
  ['/trade/futures', '?try=x&from=film&place=order&layout=2', 15, 'The desk'],
  ['/', '?from=film', 9, 'The desk'],
  ['/trade/futures', '?from=film&place=focus&layout=2', 4, 'The desk'],
  ['/trade/futures', '?from=film&place=order&layout=2', 1, 'The desk', { kept: KEPT }],
  ['/trade/futures', '?from=film&place=order&layout=2', 1, 'The desk', { kept: HERS }],
  ['/trade/futures', '?from=film&place=order&layout=2', 15, 'The desk', { kept: HERS, signedIn: false }],
  ['/trade/futures', '?from=film&place=order&layout=2', 1, 'The desk', { kept: HERS, signedIn: true }],
  ['/trade/futures', '?from=film&place=order&layout=2', 9, 'The desk', { kept: KEPT, signedIn: true }],
  ['/', '?from=film&place=home&layout=2', 0, 'This page'],
  ['/', '?from=film&place=order', 1, 'Bitcoin', { width: 390, kept: KEPT }],
  ['/trade/futures', '', null, ''],
  ['/trade/futures', '?symbol=BTC-PERP&from=filmed', null, ''],
  ['/home', '?from=film', null, ''],
  ['/login', '?from=film', null, ''],
])('%s%s waits with its first picture, then with %s empty boxes (%s, %o)', async (pathname, search, boxes, what, is = {}) => {
  vi.useFakeTimers();
  const held = boxes !== null,
    address = { pathname, search };
  vi.stubGlobal(
    'navigator',
    is.signedIn === undefined ? {} : { locks: { request: (_: string, turn: () => unknown) => Promise.resolve(turn()) } },
  );
  vi.stubGlobal('fetch', () => Promise.resolve(new Response(null, { status: is.signedIn ? 200 : 401 })));
  vi.stubGlobal('location', address);
  vi.stubGlobal('screen', { width: 1440, height: 900 });
  vi.stubGlobal('innerWidth', is.width ?? 1536);
  vi.stubGlobal('innerHeight', 730);
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  localStorage.clear();
  if (is.kept) localStorage.setItem(is.kept, '{}');
  document.body.innerHTML = '<div id="root"></div><div class="opening"><img />Opening</div>';
  new Function(bootScript(FILES))();
  // The app has started and taken the film's words out of the address; only the page's own files are still on their way.
  address.search = '';
  const waits = () =>
    [...document.head.querySelectorAll('link[rel=stylesheet][blocking=render]')].map((one) => [one.id, one.getAttribute('href')]);
  expect(waits()).toEqual(held ? [['film-held', '/hold.css']] : []);
  await vi.advanceTimersByTimeAsync(2_550);
  expect(waits()).toEqual([]);
  // Then the desk's empty boxes stand there with a word, never a figure, and in the end a way on.
  const still = document.getElementById('film-still');
  expect(still?.querySelectorAll('rect.way').length ?? null).toBe(boxes);
  expect(still?.textContent ?? '').not.toMatch(/[\d$%]/);
  const opening = { 'The desk': 'Opening the desk…', 'This page': 'Opening…', Bitcoin: 'Opening Bitcoin…' }[what] ?? 'Opening';
  expect(document.querySelector('.opening')!.textContent).toBe(opening);
  await vi.advanceTimersByTimeAsync(17_500);
  expect(document.querySelector('.opening')!.textContent).toBe(held ? `${what} isn’t opening.Try again` : 'Opening');
  localStorage.clear();
  vi.useRealTimers();
});

// Catches: somebody who rests at the film's end for a while, and at the crossing reads that the desk isn't opening although nobody had waited for it yet.
it('is late only once somebody waits for it, not while Chrome holds it out of sight', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('location', { pathname: '/trade/futures', search: '?from=film&place=charts&layout=2' });
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  Object.assign(document, { prerendering: true });
  document.body.innerHTML = '<div class="opening"><img />Opening</div>';
  const says = () => document.querySelector('.opening')!.textContent;
  new Function(bootScript(FILES))();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(says()).toBe('Opening the desk…');
  Object.assign(document, { prerendering: false });
  document.dispatchEvent(new Event('prerenderingchange'));
  await vi.advanceTimersByTimeAsync(17_400);
  expect(says()).toBe('Opening the desk…');
  await vi.advanceTimersByTimeAsync(200);
  expect(says()).toBe('The desk isn’t opening.Try again');
  Reflect.deleteProperty(document, 'prerendering');
  vi.useRealTimers();
});

// ---------------------------------------------------------------- which file holds what

const partial = <T>(some: Partial<T>): T => some as T;
const SRC = '/app/src/';
/** What each file imports at once, and what it asks for later. The four pages stand as they do in the app. */
type Files = Readonly<Record<string, { now?: readonly string[]; later?: readonly string[] }>>;
const APP: Files = {
  'main.tsx': { now: ['app/stopped.ts'], later: ['app/next-door.ts'] },
  'app/next-door.ts': { later: ['next/boot.tsx'] },
  'next/boot.tsx': {
    now: ['next/react.ts'],
    later: ['next/ui/desk/index.tsx', 'next/ui/glass/index.tsx', 'next/ui/phone/index.tsx', 'next/ui/door/index.tsx'],
  },
};
/** The file each part lies in, as the bundler asks for it: the groups that matter most first. */
function filesOf(more: Files): (id: string) => string | null {
  const all: Files = { ...APP, ...more },
    ids = [...new Set(Object.entries(all).flatMap(([id, x]) => [id, ...(x.now ?? []), ...(x.later ?? [])]))],
    by = (how: 'now' | 'later', id: string) => ids.filter((from) => all[from]?.[how]?.includes(id)).map((x) => SRC + x),
    ctx = {
      getModuleInfo: (id: string) => {
        const at = id.slice(SRC.length);
        return partial<Rolldown.ModuleInfo>({
          importedIds: (all[at]?.now ?? []).map((x) => SRC + x),
          dynamicallyImportedIds: (all[at]?.later ?? []).map((x) => SRC + x),
          importers: by('now', at),
          dynamicImporters: by('later', at),
        });
      },
    } satisfies Rolldown.ChunkingContext,
    groups = [...appChunks()].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
  return (id) => {
    for (const { name } of groups) {
      const file = typeof name === 'function' ? name(SRC + id, ctx) : null;
      if (file) return file;
    }
    return null;
  };
}

// Catches: a room that only Home opens cut Home's own file in pieces, or came along with the first look at it.
it('leaves a page whole for the parts that only that page opens, and leaves those parts out of it', () => {
  const file = filesOf({
    'next/ui/glass/index.tsx': { now: ['next/kit.ts', 'next/hero.ts'], later: ['next/ui/glass/stage.tsx', 'next/ui/glass/money.tsx'] },
    'next/ui/glass/stage.tsx': { now: ['next/kit.ts', 'next/forms.ts'] },
    'next/ui/glass/money.tsx': { now: ['next/hero.ts', 'next/forms.ts'] },
  });
  expect(file('next/ui/glass/index.tsx')).toBe('page-home');
  expect(file('next/kit.ts')).toBe('page-home');
  expect(file('next/hero.ts')).toBe('page-home');
  for (const own of ['next/ui/glass/stage.tsx', 'next/ui/glass/money.tsx', 'next/forms.ts']) expect(file(own)).toBeNull();
});

// Catches: opening Desk through Replay made its dialogs split the Desk bundle and load the chart on cold Home.
it('counts a dialog under the page that opens it even when another page can open that page', () => {
  const file = filesOf({
    'next/ui/glass/index.tsx': { later: ['next/ui/replay/index.tsx'] },
    'next/ui/phone/index.tsx': { later: ['next/ui/replay/index.tsx'] },
    'next/ui/replay/index.tsx': { later: ['next/ui/desk/index.tsx'] },
    'next/ui/desk/index.tsx': { now: ['next/chart.ts'], later: ['next/review.tsx'] },
    'next/review.tsx': { now: ['next/chart.ts'] },
  });
  expect(file('next/chart.ts')).toBe('page-desk');
  expect(file('next/review.tsx')).toBeNull();
});

// Catches: the phone's sheet brought all of Home along for the one part of it that it shares.
it('gives a file of its own to what a page shares with a part of another page', () => {
  const file = filesOf({
    'next/ui/glass/index.tsx': { now: ['next/kit.ts', 'next/hero.ts'] },
    'next/ui/phone/index.tsx': { later: ['next/ui/phone/sheet.tsx'] },
    'next/ui/phone/sheet.tsx': { now: ['next/kit.ts'] },
  });
  expect(file('next/hero.ts')).toBe('page-home');
  expect(file('next/kit.ts')).toBe('page-home-phone_later');
});

// Catches: a part that both open waited for in neither, or stood in the files of both.
it('keeps what two pages start with in one file for both, whichever parts of them need it too', () => {
  const file = filesOf({
    'next/ui/glass/index.tsx': { now: ['next/kit.ts'], later: ['next/ui/glass/tuner.tsx'] },
    'next/ui/phone/index.tsx': { now: ['next/kit.ts'], later: ['next/ui/glass/tuner.tsx'] },
    'next/ui/glass/tuner.tsx': { now: ['next/kit.ts'] },
  });
  expect(file('next/kit.ts')).toBe('page-home-phone');
  expect(file('next/ui/glass/tuner.tsx')).toBeNull();
});

// Catches: each new room of `/my` cut what everybody downloads first into one more file, so the first page grew with every one of them.
it('cuts nothing out of the first files for a later room that needs what Home and the phone start with', () => {
  const later = (names: readonly string[]) =>
    filesOf({
      'next/boot.tsx': { ...APP['next/boot.tsx'], now: ['next/live/index.ts'] },
      'next/live/index.ts': { later: ['next/live/rooms/index.ts'] },
      'next/live/rooms/index.ts': { later: names.map((name) => `next/live/rooms/${name}.ts`) },
      'next/ui/desk/index.tsx': { now: ['next/chart.ts', 'next/dec.ts'] },
      'next/ui/glass/index.tsx': { now: ['next/kit.ts', 'next/dec.ts', 'next/glass.ts'], later: ['next/ui/rooms/laptop.tsx'] },
      'next/ui/phone/index.tsx': { now: ['next/kit.ts', 'next/dec.ts', 'next/finger.ts'], later: ['next/ui/rooms/phone.tsx'] },
      'next/ui/rooms/laptop.tsx': { later: names.map((name) => `next/ui/rooms/${name}/laptop.tsx`) },
      'next/ui/rooms/phone.tsx': { later: names.map((name) => `next/ui/rooms/${name}/phone.tsx`) },
      ...Object.fromEntries(
        names.flatMap((name) => [
          [`next/live/rooms/${name}.ts`, { now: ['next/dec.ts', 'next/kit.ts'] }],
          [`next/ui/rooms/${name}/laptop.tsx`, { now: ['next/kit.ts', 'next/dec.ts', 'next/glass.ts'] }],
          [`next/ui/rooms/${name}/phone.tsx`, { now: ['next/kit.ts', 'next/dec.ts', 'next/finger.ts'] }],
        ]),
      ),
    });
  const first = ['next/kit.ts', 'next/dec.ts', 'next/glass.ts', 'next/finger.ts', 'next/chart.ts'],
    [none, eight] = [later([]), later(Array.from({ length: 8 }, (_, i) => `room${i}`))];
  expect(first.map(eight)).toEqual(first.map(none));
  expect(first.map(eight)).toEqual(['page-home-phone', 'page-desk-home-phone', 'page-home', 'page-phone', 'page-desk']);
  expect(
    ['next/live/rooms/index.ts', 'next/live/rooms/room0.ts', 'next/ui/rooms/laptop.tsx', 'next/ui/rooms/room0/phone.tsx'].map(eight),
  ).toEqual([null, null, null, null]);
});
// Catches: a later room that needs a part of the desk, and so brings all of the desk along.
it('gives what a later room needs of the desk alone one file for all of them', () => {
  const file = filesOf({
    'next/boot.tsx': { ...APP['next/boot.tsx'], now: ['next/live/index.ts'] },
    'next/live/index.ts': { later: ['next/live/rooms/index.ts'] },
    'next/live/rooms/index.ts': { later: ['next/live/rooms/card.ts', 'next/live/rooms/shop.ts'] },
    'next/live/rooms/card.ts': { now: ['next/chart.ts'] },
    'next/live/rooms/shop.ts': { now: ['next/chart.ts', 'next/ticket.ts'] },
    'next/ui/desk/index.tsx': { now: ['next/chart.ts', 'next/ticket.ts', 'next/order.ts'] },
  });
  expect(['next/chart.ts', 'next/ticket.ts', 'next/order.ts'].map(file)).toEqual(['page-desk-rooms', 'page-desk-rooms', 'page-desk']);
});

// Catches: words of the desk's frame that wait for the whole app, because what they share with the desk lies in one file with it.
it('gives a file of its own to what the frame shares with the desk', () => {
  const file = filesOf({
    'next/ui/desk/index.tsx': { now: ['next/ui/desk/boxes/desks.ts', 'next/ui/desk/Ticket.tsx'] },
    'next/frame/run.ts': { now: ['next/frame/index.ts'] },
    'next/frame/index.ts': { now: ['next/ui/desk/boxes/desks.ts'] },
  });
  expect(file('next/ui/desk/boxes/desks.ts')).toBe('page-desk-frame');
  expect(file('next/ui/desk/Ticket.tsx')).toBe('page-desk');
  expect(file('next/frame/index.ts')).toBeNull();
});

// Catches: a phone coin or desk link waiting for 3 sequential lazy chunks after mount, or Home downloading sheet files it does not open.
it('preloads phone coin sheet files only on phone coin/desk links, and fires public prices off auth on every non-door page', () => {
  const fetched: string[] = [];
  vi.stubGlobal('fetch', (url: string) => (fetched.push(url), Promise.resolve(new Response('{}', { status: 200 }))));
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('screen', { width: 1440, height: 900 });
  vi.stubGlobal('innerWidth', 393);

  vi.stubGlobal('location', { pathname: '/trade/futures', search: '?symbol=BTC-PERP' });
  new Function(bootScript(FILES, '', [], undefined, undefined, [], undefined, '', [], ['/sheet.js', '/coin.js']))();
  expect([...document.head.querySelectorAll('link')].map((one) => one.getAttribute('href'))).toEqual([
    '/phone.js',
    '/phone.css',
    '/phone.woff2',
    '/sheet.js',
    '/coin.js',
  ]);
  expect(fetched).toEqual(['/api/v1/venue/market-states', '/api/v1/venue/tickers']);

  document.head.querySelectorAll('link, script').forEach((one) => one.remove());
  fetched.length = 0;
  vi.stubGlobal('location', { pathname: '/', search: '' });
  new Function(bootScript(FILES, '', [], undefined, undefined, [], undefined, '', [], ['/sheet.js', '/coin.js']))();
  expect([...document.head.querySelectorAll('link')].map((one) => one.getAttribute('href'))).toEqual([
    '/phone.js',
    '/phone.css',
    '/phone.woff2',
  ]);
  expect(fetched).toEqual(['/api/v1/venue/market-states', '/api/v1/venue/tickers']);

  document.head.querySelectorAll('link, script').forEach((one) => one.remove());
  fetched.length = 0;
  vi.stubGlobal('location', { pathname: '/login', search: '' });
  new Function(bootScript(FILES, '', [], undefined, undefined, [], undefined, '', [], ['/sheet.js', '/coin.js']))();
  expect(fetched).toEqual([]);
});

// Catches: a name that grew with every part that shares a file, until it was too long to be written to a disk.
it('keeps the name of a file short, however many parts share what is in it', () => {
  const rooms = Array.from({ length: 40 }, (_, i) => `next/ui/phone/a_room_with_a_long_name_${i}.tsx`);
  const file = filesOf({
    'next/ui/glass/index.tsx': { now: ['next/kit.ts'] },
    'next/ui/phone/index.tsx': { later: rooms },
    ...Object.fromEntries(rooms.map((room) => [room, { now: ['next/kit.ts'] }])),
  });
  expect(file('next/kit.ts')).toBe('page-home-phone_later');
});

// Catches: a build that stops on a Mac because a part outside the app brought its whole path into the name, and two such files taken for one.
it('keeps the name short when the parts themselves have long ones, and two files apart', () => {
  const long = (letter: string) => `packages/${letter.repeat(150)}/dist/index.js`;
  const other = (letter: string) => `packages/${'a'.repeat(140)}${letter.repeat(10)}/dist/index.js`;
  const file = filesOf({
    'next/ui/glass/index.tsx': { now: ['next/kit.ts', 'next/hero.ts'] },
    'next/boot.tsx': { ...APP['next/boot.tsx'], now: ['next/live/index.ts'] },
    'next/live/index.ts': { later: [long('a'), other('b'), other('c')] },
    [long('a')]: { now: ['next/kit.ts', 'next/hero.ts'] },
    [other('b')]: { now: ['next/kit.ts'] },
    [other('c')]: { now: ['next/hero.ts'] },
  });
  const names = ['next/kit.ts', 'next/hero.ts'].map((one) => file(one) ?? '');
  expect(names.every((name) => name.startsWith('page-home') && name.length <= 160)).toBe(true);
  expect(new Set(names).size).toBe(2);
});

// Catches: a new version of the app that makes a browser load and compile React again, and a package that only a later part needs in everybody's first download.
it('gives the packages that every page starts with a file of their own, and leaves the later ones where they are used', () => {
  const react = 'node_modules/.pnpm/react@19/node_modules/react/index.js';
  const zod = 'node_modules/.pnpm/zod@4/node_modules/zod/index.js';
  const qr = 'node_modules/.pnpm/jsqr@1/node_modules/jsqr/dist/jsQR.js';
  const chart = 'node_modules/.pnpm/chart@1/node_modules/chart/index.js';
  const file = filesOf({
    'app/next-door.ts': { now: [zod, 'app/session.ts'], later: ['next/boot.tsx'] },
    'next/boot.tsx': { ...APP['next/boot.tsx'], now: [react, zod, 'next/front.tsx'] },
    'next/ui/desk/index.tsx': { now: [react, chart] },
    'next/ui/phone/index.tsx': { later: ['next/ui/phone/scan.tsx'] },
    'next/ui/phone/scan.tsx': { now: [react, qr] },
  });
  expect(file(react)).toBe('vendor');
  // The door and the app both use it: in the door's file it would come again with every change there.
  expect(file(zod)).toBe('vendor');
  expect(file('next/boot.tsx')).toBe('start');
  expect(file('next/front.tsx')).toBe('start');
  expect(file('app/next-door.ts')).toBe('door');
  expect(file('app/session.ts')).toBe('door');
  expect(file(chart)).toBe('page-desk');
  expect(file(qr)).toBeNull();
});
