// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bootScript } from './boot';
import { ASKING, couldNotOpen, FOR_EVERYBODY, FRONT_MEMORY, remembersNext } from './front';
import { inNext } from './next-paths';

const here = dirname(fileURLToPath(import.meta.url));
const html = document.documentElement;
/** The new front's files: what each of its pages starts with. */
const both = (name: string) => [`/${name}.js`, `/${name}.woff2`];
const OLD = { sheets: ['/old.css'], scripts: ['/old.js'] };
const FILES = { start: ['/boot.js', '/boot.css'], desk: both('desk'), home: both('home'), phone: both('phone'), door: both('door') };

/** What the head script writes into the page while it is read. */
let written = '';
beforeEach(() => {
  written = '';
  vi.spyOn(document, 'write').mockImplementation((...text) => {
    written += text.join('');
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  for (const name of ['data-boot', 'data-product', ASKING, FOR_EVERYBODY]) html.removeAttribute(name);
  localStorage.clear();
  sessionStorage.clear();
  document.head.querySelectorAll('link').forEach((one) => one.remove());
});

describe('index.html and the frame', () => {
  const source = readFileSync(join(here, '../../index.html'), 'utf8');

  it('keeps the no-eval setting ahead of the app module', () => {
    expect(source).toMatch(/<script src="\/assets\/no-eval-v1\.js"><\/script>\s*<script type="module"/);
  });
});

// Catches: a browser that was never here getting today's screens, or today's sign-in page, once the new front is for everybody; and
// the opposite: anybody getting the new one while it is for a few. The head script and the app have to decide the same. And a page that
// fetches the files of the front it doesn't open, more than half as much again as its own.
it.each([
  ['a new browser at Home', '/home', { everybody: true }, true],
  ['a new browser at the sign-in page', '/login', { everybody: true }, true],
  ['a new browser that makes an account', '/register', { everybody: true }, true],
  ['a new browser at an address that only today’s app had', '/verification', { everybody: true }, true],
  ['somebody who presses the link in a mail', '/confirm-email', { memory: true }, true],
  ['somebody who presses a link from Support', '/support/guest/verify', { everybody: true, memory: true }, false],
  ['a browser that had it before, at an address from a notice', '/trade/positions', { memory: true }, true],
  ['a browser that never had it, there', '/trade/positions', {}, false],
  ['a browser that just heard a no', '/home', { everybody: true, no: true }, false],
  ['a new browser while the new front is for a few', '/home', {}, false],
  ['a browser that had it before', '/home', { memory: true }, true],
])('the page decides before it draws for %s', (_who, pathname, is: { everybody?: boolean; no?: boolean; memory?: boolean }, asks) => {
  vi.stubGlobal('location', { pathname, search: '' });
  if (is.everybody) html.setAttribute(FOR_EVERYBODY, '');
  if (is.memory) localStorage.setItem(FRONT_MEMORY, 'next');
  if (is.no) couldNotOpen();
  const turns = vi.fn(() => Promise.resolve());
  vi.stubGlobal('navigator', { locks: { request: turns } });
  new Function(bootScript(OLD, FILES))();
  expect(html.hasAttribute(ASKING)).toBe(asks);
  // who this is, is asked at once by the new front alone: the old one asks by itself, and two answers end each other's sign-in
  expect(turns).toHaveBeenCalledTimes(asks ? 1 : 0);
  expect(remembersNext() && inNext(pathname)).toBe(asks);
  const hints = [...document.head.querySelectorAll('link')].map((one) => one.getAttribute('href'));
  expect(hints.includes('/boot.js')).toBe(asks);
  expect(['/old.css', '/old.js'].map((name) => written.includes(`"${name}"`))).toEqual([!asks, !asks]);
});

// Catches: a page of the new front whose own files come only after the server has said who this is, or the files of another one in their place.
it.each([
  ['/home', 1440, 'home'],
  ['/coin/BTC', 1440, 'home'],
  ['/trade/futures', 1440, 'desk'],
  ['/login', 393, 'door'],
  ['/trade/futures', 393, 'phone'],
])('asks for everything at once that %s starts with in a window of %i', (pathname, width, own) => {
  vi.stubGlobal('location', { pathname, search: '' });
  vi.stubGlobal('screen', { width: 1440, height: 900 });
  vi.stubGlobal('innerWidth', width);
  localStorage.setItem(FRONT_MEMORY, 'next');
  new Function(bootScript(OLD, FILES))();
  const hints = [...document.head.querySelectorAll('link')].map((one) => [one.rel, one.getAttribute('href'), one.getAttribute('as')]);
  expect(hints).toEqual([
    ['modulepreload', '/boot.js', null],
    ['preload', '/boot.css', 'style'],
    ['modulepreload', `/${own}.js`, null],
    ['preload', `/${own}.woff2`, 'font'],
  ]);
});
