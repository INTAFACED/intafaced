// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { bootScript } from './boot';

const here = dirname(fileURLToPath(import.meta.url));
/** What each page of the app starts with. */
const both = (name: string) => [`/${name}.js`, `/${name}.css`, `/${name}.woff2`];
const FILES = { desk: both('desk'), home: both('home'), phone: both('phone'), door: both('door') };

afterEach(() => {
  vi.unstubAllGlobals();
  document.head.querySelectorAll('link').forEach((one) => one.remove());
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
  const hints = [...document.head.querySelectorAll('link')].map((one) => [one.rel, one.getAttribute('href'), one.getAttribute('as')]);
  expect(hints).toEqual([
    ['modulepreload', `/${own}.js`, null],
    ['preload', `/${own}.css`, 'style'],
    ['preload', `/${own}.woff2`, 'font'],
  ]);
});
