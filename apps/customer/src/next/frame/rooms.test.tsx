// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FRAME } from '../base/first-picture';
import { recordedOffered } from '../base/recorded';
import { visitAt } from '../places';
import { MOVE } from '../ui/first/words';
import { DoorFace } from '../ui/glass/door-face';
import first from './first';
import { roomAt, ROOMS } from './rooms';

const here = dirname(fileURLToPath(import.meta.url)),
  read = (file: string) => readFileSync(join(here, '..', file), 'utf8');
const ANN = '0f6c1c5e-0000-4000-8000-00000000000a';
const shade = () => document.getElementById(FRAME)?.shadowRoot ?? null;
/** Opens that address. What it returns is the server saying who this is. */
const open = (page: 'home' | 'phone', path = '/home') => {
  document.getElementById(FRAME)?.remove();
  document.body.innerHTML = '<div id="root"></div>';
  history.replaceState(null, '', path);
  const asked: { tell?: (userId: string | null) => void } = {},
    drew = first({ page, sheets: [], letters: '/glass.woff2', asked });
  return { drew, says: (userId: string | null) => asked.tell!(userId) };
};
const app = async (inside: string) => {
  document.getElementById('root')!.innerHTML = inside;
  await vi.advanceTimersByTimeAsync(1);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (draw: () => void) => draw());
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
  for (const [name, , ...paths] of ROOMS)
    for (const path of paths) expect(visitAt({ pathname: path, search: '', hash: '' } as Location).room).toBe(name.toLowerCase());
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
    app = `${read('ui/glass/index.tsx')} ${read('ui/columns/kit.tsx')}`,
    dock = `${read('ui/phone/dock.tsx')} ${read('ui/columns/kit.tsx')}`;
  expect(paths).toHaveLength(5);
  for (const path of paths) for (const file of [app, dock]) expect(file).toContain(`'${path}'`);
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
  expect(asks()).toBe(MOVE);
  expect(read('ui/first/welcome.tsx')).toContain(`<h2>{beside === undefined ? 'Your trades, copied here' : MOVE}</h2>`);
  expect(recordedOffered()).toBe(false);
  page.says(ANN);
  expect(asks()).toBeUndefined();
  page = open('phone', '/money');
  page.says(null);
  expect(asks()).toBeUndefined();
});

// Catches: words that stand on nothing until the app has drawn its glass, and a frame that stays where none can be drawn.
it('goes once the glass of the app is drawn', async () => {
  const pool = (is: string) => `<canvas class="pool"${is}></canvas><div class="glass"><main></main></div>`;
  open('home');
  await app(pool(''));
  expect(shade()).not.toBeNull();
  document.querySelector('canvas')!.setAttribute('width', '1536');
  await vi.advanceTimersByTimeAsync(1);
  expect(shade()).toBeNull();
  open('home');
  await app(pool(''));
  await vi.advanceTimersByTimeAsync(700);
  expect(shade()).toBeNull();
  open('phone');
  await app('<div class="ph"><div class="page bare"><canvas class="pool"></canvas></div></div>');
  expect(shade()).toBeNull();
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
  // The height of the phone's first card is that of these words.
  ['ui/first/first.css', '.ph .ft-first.ft-start.ft-visitor .ft-intro h2', ['font-size: clamp(19px, 5.35vw, 23px)']],
  ['ui/phone/phone.css', '.ph', ['--side: 10px', '--foot: max(10px, calc(var(--bottom) - 8px))']],
])('knows the numbers of %s, %s', (file, rule, numbers) => {
  const css = read(file),
    from = css.indexOf(`\n${rule} {`),
    text = css.slice(from, css.indexOf('\n}', from));
  expect(from).toBeGreaterThan(-1);
  for (const one of numbers) expect(text).toContain(one);
});
