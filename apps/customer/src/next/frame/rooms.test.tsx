// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FRAME } from '../base/first-picture';
import { recordedOffered } from '../base/recorded';
import { visitAt } from '../places';
import { ONE_ACCOUNT } from '../ui/first/words';
import { DoorFace } from '../ui/glass/door-face';
import first from './first';
import { ROOMS } from '../ui/phone/dock-rooms';
import { PATHS, roomAt } from './rooms';

const here = dirname(fileURLToPath(import.meta.url)),
  read = (file: string) => readFileSync(join(here, '..', file), 'utf8');
const ANN = '0f6c1c5e-0000-4000-8000-00000000000a';
const shade = () => document.getElementById(FRAME)?.shadowRoot ?? null;
/** The page's first picture comes at once here, and every later one after 16 ms. */
const pictures = { first: true };
const begins = (given: Parameters<typeof first>[0]): boolean => {
  pictures.first = true;
  const drew = first(given);
  pictures.first = false;
  return drew;
};
/** Opens that address. What it returns is the server saying who this is. */
const open = (page: 'home' | 'phone', path = '/home') => {
  document.getElementById(FRAME)?.remove();
  document.body.innerHTML = '<div id="root"></div>';
  history.replaceState(null, '', path);
  const asked: { tell?: (userId: string | null) => void } = {},
    drew = begins({ page, sheets: [], letters: '/glass.woff2', asked });
  return { drew, says: (userId: string | null) => asked.tell!(userId) };
};
const app = async (inside: string) => {
  document.getElementById('root')!.innerHTML = inside;
  await vi.advanceTimersByTimeAsync(1);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (draw: () => void) => (pictures.first ? draw() : setTimeout(draw, 16)));
  vi.stubGlobal(
    'FontFace',
    class {
      loaded = new Promise(() => undefined);
    },
  );
  Object.defineProperty(document, 'fonts', { configurable: true, value: { add: () => undefined } });
  vi.stubGlobal('innerWidth', 1536);
  vi.stubGlobal('innerHeight', 730);
  localStorage.clear();
});
afterEach(() => {
  document.getElementById(FRAME)?.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Catches: another room lit than the one that opens, and the frame of a room over a page that has none.
it('stands at the address of each room, and at no other', () => {
  ROOMS.forEach(([name], i) => {
    for (const path of PATHS[i]!) expect(visitAt({ pathname: path, search: '', hash: '' } as Location).room).toBe(name);
  });
  for (const path of ['/coin/BTC', '/replay', '/login', '/uc/account', '/trade/futures']) expect(roomAt(path)).toBe(-1);
  expect(open('home', '/uc/account').drew).toBe(false);
  expect(shade()).toBeNull();
  open('phone', '/money');
  expect(shade()!.querySelector('.on')!.textContent).toBe('Money');
});

// Catches: signs that change under somebody's eyes when the app takes over.
it('has the signs of the app itself', () => {
  open('home');
  const paths = [...shade()!.querySelectorAll('path')].map((one) => one.getAttribute('d')!),
    app = `${read('ui/glass/index.tsx')} ${read('ui/columns/kit.tsx')}`;
  expect(paths).toHaveLength(5);
  for (const path of paths) expect(app).toContain(`'${path}'`);
  const rects = (html: string) =>
    [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('rect')].map((one) =>
      ['x', 'y', 'width', 'height'].map((side) => Number(one.getAttribute(side)).toFixed(3)),
    );
  expect(rects(shade()!.querySelector('.door')!.outerHTML)).toEqual(rects(renderToStaticMarkup(<DoorFace on={false} />)));
});

// Catches: cards of a visitor's Home before somebody's own, and somebody's Home drawn for whoever comes after them.
it("has a visitor's cards, and of somebody's own only the one that is always there", () => {
  let page = open('home');
  const cards = () => shade()!.querySelectorAll('main b').length;
  expect(cards()).toBe(7);
  page.says(ANN);
  expect(cards()).toBe(1);
  localStorage.setItem(`intafaced.next.${ANN}.last-seen`, '{}');
  page = open('home');
  expect(cards()).toBe(1);
  page.says(null);
  expect(cards()).toBe(7);
  vi.stubGlobal('innerWidth', 1000);
  open('home');
  expect(cards()).toBe(0);
  expect(open('phone').drew).toBe(true);
  expect(cards()).toBe(0);
});

// Catches: the phone's first card with other words than the app's, or drawn where something else stands first: in another room, before somebody's own
// money, and before every visitor once the recorded hour is offered to them (`base/recorded.ts`).
it('asks a visitor on the phone what the app will ask them, and nobody else', () => {
  let page = open('phone');
  const asks = () => shade()!.querySelector('strong')?.textContent;
  expect(asks()).toBe(ONE_ACCOUNT);
  expect(shade()!.querySelector('em')!.textContent).toBe('Opening…');
  expect(read('ui/first/doors.tsx')).toContain('<h2>{ONE_ACCOUNT}</h2>');
  expect(recordedOffered()).toBe(false);
  page.says(ANN);
  expect(asks()).toBeUndefined();
  page = open('phone', '/money');
  page.says(null);
  expect(asks()).toBeUndefined();
});

// Catches: the same letters under two ranges, which the browser takes for two faces and may fetch twice.
it('has the letters of the app in the same weights and widths', () => {
  const [, weight, stretch] = /FontFace\('Glass'.*weight: '([^']+)', stretch: '([^']+)'/.exec(read('frame/first.ts'))!;
  for (const file of ['ui/glass/glass.css', 'ui/phone/phone.css'])
    expect(/font-family: Glass;[^}]*/.exec(read(file))![0]).toMatch(new RegExp(`font-weight: ${weight};\\s+font-stretch: ${stretch};`));
});

const pool = (is = '') => `<canvas class="pool"${is}></canvas><div class="glass"><main></main></div>`,
  phone = (inside = '', is = ' width="390"') =>
    `<div class="ph"><div class="page"><canvas class="pool"${is}></canvas>${inside}</div></div>`,
  // The page has a ground of its own, and with a `z-index` below zero the frame would lie under that.
  behind = () => {
    const { style, nextElementSibling } = document.getElementById(FRAME)!;
    return style.zIndex === '0' && nextElementSibling === document.body && getComputedStyle(document.body).background.startsWith('none');
  };
// Catches: whoever opens Home every day waiting for letters that only a first visit's frame needs. The app itself asks for them.
it('asks for no letters where this version of that page has stood before', async () => {
  const comes = (page: 'home' | 'phone') => {
    document.getElementById(FRAME)?.remove();
    document.body.innerHTML = '<div id="root"></div>';
    return begins({ page, sheets: [], letters: '/glass.woff2', asked: {}, version: 'one' });
  };
  expect(comes('home')).toBe(true);
  await app(pool(' width="1536"'));
  await vi.advanceTimersByTimeAsync(50);
  expect(shade()).toBeNull();
  expect(comes('home')).toBe(false);
  expect(shade()!.querySelector('nav')).not.toBeNull();
  expect(comes('phone')).toBe(true);
});

/** The graphics chip of the page, which is done when this says so. */
const chip = { done: false };
beforeEach(() => {
  chip.done = true;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      ({
        SIGNALED: 1,
        fenceSync: () => ({}),
        flush: () => undefined,
        isContextLost: () => false,
        getSyncParameter: () => Number(chip.done),
      }) as never,
  );
});
const glass = () => getComputedStyle(document.querySelector('canvas')!).visibility;
// Catches: Home's own words held back by a frame in front of them, words that stand on nothing until the glass of the app is on the screen, and a frame
// that stays where none can be drawn or in another room.
it("lies behind Home's own words, and goes once the glass of the app is drawn", async () => {
  open('home');
  expect(behind()).toBe(false);
  chip.done = false;
  await app(pool());
  await vi.advanceTimersByTimeAsync(3_000);
  expect(behind()).toBe(true);
  // An empty canvas is black, and would lie over it.
  expect(glass()).toBe('hidden');
  document.querySelector('canvas')!.setAttribute('width', '1536');
  await vi.advanceTimersByTimeAsync(300);
  // The page has asked for the glass, and the chip hasn't drawn it yet.
  expect([behind(), glass()]).toEqual([true, 'hidden']);
  chip.done = true;
  await vi.advanceTimersByTimeAsync(20);
  expect(shade()).toBeNull();
  expect(glass()).not.toBe('hidden');
  open('home');
  await app(pool());
  await vi.advanceTimersByTimeAsync(10_100);
  expect(shade()).toBeNull();
  open('home');
  await app(pool(' class="bare"').replace('class="pool" class="bare"', 'class="pool bare"'));
  expect(shade()).toBeNull();
  open('home');
  await app(pool());
  history.replaceState(null, '', '/money');
  await app(pool());
  expect(shade()).toBeNull();
});

// Catches: the edge of the frame's cards over the app's own, which is brighter for the moment in which both stand there.
it("leaves the edge to the app's cards where they have one", async () => {
  const edge = () => !document.getElementById(FRAME)!.matches('.edged');
  expect(read('frame/rooms.css')).toMatch(/:host\(\.behind\.edged\) :is\(b, \.line, nav\) \{\s+box-shadow: none;/);
  open('home');
  await app(pool());
  expect([behind(), edge()]).toEqual([true, true]);
  chip.done = false;
  document.querySelector('canvas')!.setAttribute('data-css-rim', '');
  await vi.advanceTimersByTimeAsync(5);
  expect(edge()).toBe(false);
  open('phone', '/money');
  await app(phone('', ''));
  expect([behind(), edge()]).toEqual([true, false]);
});

// Catches: the phone's first card there, gone and there again, because the app asks its question a moment after the rest of the page, and its glass for a
// moment under the card that stood there before.
it('waits on the phone until the app asks a visitor its question, and for nothing else', async () => {
  open('phone');
  await app(phone());
  await vi.advanceTimersByTimeAsync(300);
  // In front of a page that is about to change.
  expect([shade() !== null, behind()]).toEqual([true, false]);
  await app(phone('<div class="ft-stranger"></div>'));
  expect([behind(), glass()]).toEqual([true, 'hidden']);
  await vi.advanceTimersByTimeAsync(50);
  expect(shade()).toBeNull();
  // Where the app doesn't ask.
  open('phone');
  await app(phone());
  await vi.advanceTimersByTimeAsync(1_600);
  expect(shade()).toBeNull();
  // In another room everything of the frame is there with the page, and so are somebody's own words.
  for (const somebody of [false, true]) {
    const page = open('phone', somebody ? '/' : '/money');
    if (somebody) page.says(ANN);
    await app(phone('', ''));
    expect(behind()).toBe(true);
    await app(phone());
    await vi.advanceTimersByTimeAsync(50);
    expect(shade()).toBeNull();
  }
  // Something else opened there.
  open('phone');
  await app('<p>Another page</p>');
  expect(shade()).toBeNull();
});

// Catches: a frame whose bar, rail, dock or cards stand elsewhere than the app's, because one of the two changed. A browser holds both together on every
// measured run; here at least the numbers they share.
it.each([
  ['ui/glass/glass.css', '.glass .rail', ['left: 14px', 'top: 64px', 'width: 58px', 'padding: 5px']],
  ['ui/glass/glass.css', '.glass main', ['inset: 64px 14px 14px 84px']],
  ['ui/glass/glass.css', '.home', ['gap: 11px', 'minmax(300px, 38%) minmax(0, 1fr) / minmax(0, 1.04fr) minmax(0, 1fr) 384px']],
  ['ui/glass/door-face.css', '.glass .door', ['left: 14px', 'bottom: 14px', 'width: 58px', 'height: 66px']],
  ['ui/glass/palette.css', '.glass .palette', ['width: min(640px, 46vw)', 'height: 42px', 'calc(100vw - 404px)']],
  ['ui/phone/phone.css', '.ph .dock', ['--h: 104px']],
  ['ui/phone/phone.css', '.ph .say', ['left: 6px', 'bottom: 56px', 'height: 42px']],
  ['ui/phone/phone.css', '.ph .rooms', ['left: 6px', 'bottom: 5px', 'height: 48px']],
  // Where the first words of the phone's first card stand.
  ['ui/first/doors.css', '.ph .ft-doors', ['padding: 4px 16px 6px', 'padding-block-start: 16px', 'font-size: 16px']],
  ['ui/phone/phone.css', '.ph', ['--side: 10px', '--foot: max(10px, calc(var(--bottom) - 8px))']],
])('knows the numbers of %s, %s', (file, rule, numbers) => {
  const css = read(file),
    from = css.indexOf(`\n${rule} {`),
    text = css.slice(from, css.indexOf('\n}', from));
  expect(from).toBeGreaterThan(-1);
  for (const one of numbers) expect(text).toContain(one);
});
