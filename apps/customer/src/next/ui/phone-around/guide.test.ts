// @vitest-environment happy-dom
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Tells } from '../../base/phone-around';

const here = dirname(fileURLToPath(import.meta.url));
const SEEN = 'intafaced.next.around',
  HERE = 'intafaced.next.around.at';
const host = () => document.getElementById('phone-around'),
  root = () => document.getElementById('root')!,
  press = (what: string) =>
    [...host()!.querySelectorAll<HTMLElement>(what)]
      .find((one) => !one.closest('[inert]'))!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
const MARKETS =
  '<div class="ph"><div class="markets"><div class="filter"><div class="lens" data-on="far"></div></div><div class="list"><button class="ln-row"></button></div></div></div>';
let told: Tells[] = [];
const hears = (e: Event) => void told.push((e as CustomEvent<Tells>).detail);

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules();
  told = [];
  document.body.innerHTML = '<div id="root"></div>';
  // Less movement: each picture stands there as it ends, and nothing depends on a clock of the screen.
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
  addEventListener('phone-around', hears);
});
afterEach(() => {
  removeEventListener('phone-around', hears);
  host()?.remove();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const opens = async () => {
  (await import('./guide')).default();
  await vi.advanceTimersByTimeAsync(800);
};
/** On to page `n` with the button that stands there. */
const goes = (n: number) => {
  for (let i = 0; i < n; i += 1) press('.main');
  expect(host()!.dataset['page']).toBe(String(n));
};

// Catches: somebody new who is caught in the pictures. Every way out has to end at an app that hears the hand again, also when the app never came.
it.each([
  ['Skip on the welcome', 0, '[data-do=skip]', false],
  ['Skip on the first picture', 1, '[data-do=skip]', false],
  ['Skip on the second', 2, '[data-do=skip]', false],
  ['Skip on the last', 3, '[data-do=skip]', true],
  ['Open Markets at the end', 3, '.pa-foot .main', true],
] as const)('%s reaches the app', async (_what, page, out, unusual) => {
  await opens();
  goes(page);
  expect(root().inert).toBe(true);
  expect(root().style.visibility).toBe(page < 3 ? 'hidden' : '');
  root().innerHTML = MARKETS;
  press(out);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(host()).toBeNull();
  expect(root().inert).toBe(false);
  expect(root().style.visibility).toBe('');
  expect(told).toContainEqual({ is: 'leaves', unusual });
  expect(told.at(-1)).toEqual({ is: 'over' });
});
it('lets go of an app whose Markets never come, and of one that says itself what is missing', async () => {
  await opens();
  press('[data-do=skip]');
  await vi.advanceTimersByTimeAsync(2_000);
  expect(host()!.textContent).toContain('Opening Markets…');
  await vi.advanceTimersByTimeAsync(11_000);
  expect(host()).toBeNull();
  expect(root().inert).toBe(false);

  await opens();
  goes(2);
  root().innerHTML = '<p class="waiting"></p>';
  await vi.advanceTimersByTimeAsync(0);
  expect(host()).toBeNull();
  expect(root().style.visibility).toBe('');
  expect(root().inert).toBe(false);
});

// Catches: the same person met by it at every visit, or thrown back to its start by a page that loaded again. The app and the guide ask the same browser.
it('is shown once, and goes on where it was after a reload', async () => {
  const { comesNew } = await import('../../../app/comes-new');
  const at = { pathname: '/', search: '', hash: '' };
  expect(comesNew(at, Object.keys(localStorage))).toBe(true);
  await opens();
  expect(comesNew(at, Object.keys(localStorage))).toBe(false);
  goes(2);
  expect(sessionStorage.getItem(HERE)).toBe('2');
  host()!.remove();
  vi.resetModules();
  expect((await import('../../base/phone-around')).phoneAround.asks({ ...at, pathname: '/trade' })).toBe(true);
  await opens();
  expect(host()!.dataset['page']).toBe('2');
  root().innerHTML = MARKETS;
  press('[data-do=skip]');
  await vi.advanceTimersByTimeAsync(2_000);
  expect(localStorage.getItem(SEEN)).toBe('seen');
  expect(sessionStorage.getItem(HERE)).toBeNull();
  vi.resetModules();
  expect((await import('../../base/phone-around')).phoneAround.asks({ ...at, pathname: '/trade' })).toBe(false);
});

it('opens for whoever is signed in only when their link asks for it', async () => {
  const at = (search: string) => ({ pathname: '/', search, hash: '' });
  for (const [search, opens_] of [
    ['', false],
    ['?around', true],
  ] as const) {
    localStorage.clear();
    vi.resetModules();
    const { phoneAround } = await import('../../base/phone-around');
    expect(phoneAround.asks(at(search))).toBe(true);
    expect(phoneAround.begin(true)).toBe(opens_);
    phoneAround.over();
  }
});

it('never shows itself to somebody signed in elsewhere, and waits for no answer that never comes', async () => {
  const asks = (answer: Promise<unknown>) => vi.stubGlobal('__ifcAsked', { answer });
  asks(Promise.resolve({ ok: true }));
  await opens();
  expect(host()).toBeNull();
  expect(root().inert).toBeFalsy();
  asks(Promise.resolve({ ok: false }));
  await opens();
  expect(host()!.dataset['page']).toBe('0');
  host()!.remove();
  asks(new Promise(() => undefined));
  await opens();
  expect(host()!.dataset['page']).toBe('0');
});

// Catches: a picture of an order that sends one. The guide knows no way to: it brings nothing of the app along, asks nobody for anything, and has no form.
it('can neither order nor sign', async () => {
  const files = readdirSync(here).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts') && name !== 'live.ts');
  expect(files.length).toBeGreaterThan(5);
  for (const name of files) {
    const source = readFileSync(join(here, name), 'utf8');
    for (const [, from] of source.matchAll(/^import (?!type )[^;]*?from '([^']+)'/gms))
      expect(`${name}: ${from}`).toMatch(/: \.\/[a-z.-]+(\?inline)?$/);
    expect(source).not.toMatch(/\bfetch\b|XMLHttpRequest|WebSocket|sendBeacon|ethereum\b|import\(/);
  }
  const asks = vi.fn();
  vi.stubGlobal('fetch', asks);
  await opens();
  root().innerHTML = `${MARKETS}<form><button>Buy</button></form>`;
  const sends = vi.fn();
  root().querySelector('form button')!.addEventListener('click', sends);
  goes(3);
  expect(host()!.querySelector('form, input, a')).toBeNull();
  press('.pa-foot .main');
  await vi.advanceTimersByTimeAsync(2_000);
  expect(asks).not.toHaveBeenCalled();
  expect(sends).not.toHaveBeenCalled();
});

// Catches: a figure that doesn't add up with the one beside it, at any moment of the pictures.
it('adds up at every step', async () => {
  const { accountAt, orderAt, tradeAt, TRADES, STOP_FIRST, STOP_THEN, FALL } = await import('./figures');
  for (let i = 0; i <= FALL * 1_000; i += 1) {
    const now = accountAt(-i / 1_000);
    expect(now.trades + now.coins).toBe(now.all);
    expect(now.worth - now.all).toBe(accountAt(0).worth);
    expect(TRADES.reduce((sum, one) => sum + tradeAt(one, -i / 1_000).result, 0)).toBe(now.open);
  }
  for (let stop = Math.min(STOP_FIRST, STOP_THEN); stop <= Math.max(STOP_FIRST, STOP_THEN); stop += 1)
    expect(orderAt(stop).loss).toBe(-10_000);
});
