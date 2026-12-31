// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LATE_MS, watchFiles } from './late-files';
import { ONCE_IN_MS } from './stopped';

const at = (name: string) => `https://x.test/assets/${name}`;
let here: { name: string; startTime: number; responseEnd: number; initiatorType: string; responseStatus: number }[], now: number;
const reload = vi.fn(),
  stop = vi.fn(),
  ask = vi.fn();
const lineBack: (() => void)[] = [];
/** A file of the page is here. */
const comes = (name: string, by = 'link', status = 200, startTime = 0) =>
  here.push({ name: at(name), startTime, responseEnd: now, initiatorType: by, responseStatus: status });
const pass = async (ms: number) => {
  now += ms;
  await vi.advanceTimersByTimeAsync(ms);
};
/** The files that were asked for again come once this is called. */
const answers = () => {
  const all: (() => void)[] = [];
  ask.mockImplementation(() => new Promise((go) => all.push(() => go(new Response('')))));
  return () => all.forEach((go) => go());
};
const says = () => document.querySelector('.opening')!.textContent;
const open = (framed = false) => {
  // The page before it is gone, and what waited there with it.
  vi.clearAllTimers();
  lineBack.length = 0;
  here = [];
  now = 0;
  document.head.innerHTML = '<link rel="icon" href="https://x.test/brand/icon.svg">';
  for (const name of ['start.js', 'desk.js']) {
    const hint = document.createElement('link');
    Object.assign(hint, { rel: 'modulepreload', href: at(name) });
    document.head.append(hint);
  }
  document.body.innerHTML = '<div id="root"></div><div class="opening"><img />Opening</div>';
  (new Function(`return ${watchFiles}`)() as (framed: boolean) => void)(framed);
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('performance', { now: () => now, getEntriesByType: () => here });
  vi.stubGlobal('location', { reload });
  vi.stubGlobal('stop', stop);
  vi.stubGlobal('fetch', ask);
  vi.stubGlobal('addEventListener', (what: string, tell: () => void) => what === 'online' && lineBack.push(tell));
  vi.stubGlobal('navigator', { onLine: true });
  sessionStorage.clear();
  reload.mockClear();
  ask.mockReset().mockImplementation(() => new Promise(() => {}));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Catches: a page that stands there for ever because one of its files hangs, one that asks for all of them again, and one that opens itself in a circle.
it('says that a file is missing, asks for it again and opens again with it, once', async () => {
  const bring = answers();
  open();
  await pass(300);
  comes('desk.js');
  await pass(LATE_MS - 100);
  expect(says()).toBe('Opening');
  await pass(200);
  expect(says()).toBe('Some files haven’t arrived. Asking again…');
  expect(ask.mock.calls.map(([name]) => name)).toEqual([at('start.js')]);
  expect(reload).not.toHaveBeenCalled();
  bring();
  await pass(10);
  expect(reload).toHaveBeenCalledOnce();

  // And it hangs again.
  open();
  await pass(LATE_MS + 10);
  bring();
  await pass(10);
  expect(reload).toHaveBeenCalledOnce();
  expect(says()).toBe('INTAFACED isn’t opening.Try again');
  document.querySelector<HTMLElement>('.opening button')!.click();
  expect(reload).toHaveBeenCalledTimes(2);

  // A while later it may again.
  open();
  vi.setSystemTime(Date.now() + 2 * ONCE_IN_MS);
  await pass(LATE_MS + 10);
  bring();
  await pass(10);
  expect(reload).toHaveBeenCalledTimes(3);
});

// Catches: a slow line taken for a dead one, so that somebody who had nearly everything begins from nothing.
it('lets a slow line go on', async () => {
  const bring = answers();
  open();
  for (const name of ['a.js', 'b.js', 'desk.js']) {
    await pass(LATE_MS - 500);
    comes(name);
  }
  // What took so long for the small ones takes as long again for the largest.
  await pass(3 * (LATE_MS - 500) - 500);
  expect(says()).toBe('Opening');
  expect(ask).not.toHaveBeenCalled();
  await pass(1_000);
  expect(ask).toHaveBeenCalledOnce();
  // Its own file comes after all, before the one that was asked for beside it.
  comes('start.js');
  bring();
  await pass(3 * LATE_MS);
  expect(reload).not.toHaveBeenCalled();
  expect(document.querySelector('.opening button')).toBeNull();
});

// Catches: words that come after twelve seconds instead of seven, because the app fetched something else while it waited for the file that hangs.
it('takes no file that was asked for later for a sign that the missing one is still coming', async () => {
  open();
  await pass(900);
  comes('start.js');
  await pass(LATE_MS - 800);
  await pass(100);
  comes('search.js', 'script', 200, now - 60);
  await pass(500);
  expect(says()).toBe('Opening');
  await pass(200);
  expect(says()).toMatch(/Asking again/);
  expect(ask.mock.calls.map(([name]) => name)).toEqual([at('desk.js')]);
});

// Catches: a file that the server doesn't have any more after a new version, taken for one that came.
it('counts a file that was refused as missing', async () => {
  ask.mockImplementation(() => Promise.resolve(new Response('', { status: 404 })));
  open();
  comes('desk.js');
  comes('start.js', 'script', 404);
  await pass(LATE_MS + 10);
  expect(reload).toHaveBeenCalledOnce();
});

// Catches: a browser whose every connection hangs, where asking again hangs too, and so does the page itself as long as nothing lets go of one.
it('opens again when nothing at all comes', async () => {
  open(true);
  await pass(LATE_MS + 10);
  expect(says()).toMatch(/Asking again/);
  await pass(LATE_MS + 10);
  expect(reload).toHaveBeenCalledOnce();
  expect(stop.mock.invocationCallOrder.at(-1)).toBeLessThan(reload.mock.invocationCallOrder[0]!);
});

// Catches: the browser's own error page in place of ours, because the page was opened again without a line or while the server is down.
it.each([
  [false, 'You are offline.', () => Promise.reject(new TypeError('no line'))],
  [true, 'INTAFACED isn’t opening.', () => Promise.reject(new TypeError('refused'))],
  [true, 'INTAFACED isn’t opening.', () => Promise.resolve(new Response('', { status: 502 }))],
])('waits for the line, and lets the person decide (%s, %s)', async (onLine, words, answer) => {
  vi.stubGlobal('navigator', { onLine });
  ask.mockImplementation(answer);
  open();
  await pass(LATE_MS + 10);
  expect(says()).toBe(`${words}Try again`);
  await pass(5 * LATE_MS);
  expect(document.querySelectorAll('.opening button')).toHaveLength(1);
  expect(reload).not.toHaveBeenCalled();
  lineBack.forEach((tell) => tell());
  expect(reload).toHaveBeenCalledOnce();
});

// Catches: words over the app or over its own page that says what stopped, and a page that opens again under somebody's hands.
it.each(['app', 'its own words', 'all files'])('is silent once the app speaks for itself: %s', async (what) => {
  open();
  await pass(100);
  if (what === 'app') document.getElementById('root')!.innerHTML = '<main></main>';
  else if (what === 'all files') ['start.js', 'desk.js'].forEach((name) => comes(name));
  else document.body.insertAdjacentHTML('beforeend', '<main id="stopped"></main>');
  await pass(5 * LATE_MS);
  expect(says()).toBe('Opening');
  expect(ask).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
});
