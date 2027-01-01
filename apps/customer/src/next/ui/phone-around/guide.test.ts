// @vitest-environment happy-dom
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MARKETS as WELCOME } from '../first/words.ts';
import type { Quote } from '../../plug';
import type { Asset, Figures } from '../../plug/markets';
import type { Shown, Tells, Told } from '../../base/phone-around';
import type { Read } from './live';

const here = dirname(fileURLToPath(import.meta.url));
const SEEN = 'intafaced.next.around',
  HERE = 'intafaced.next.around.at';
const host = () => document.getElementById('phone-around'),
  root = () => document.getElementById('root')!,
  press = (what: string) =>
    [...host()!.querySelectorAll<HTMLElement>(what)]
      .find((one) => !one.closest('[inert],[data-shut]'))!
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
const one = (id: string, name = id): Shown => ({
  id,
  name,
  sub: [id, '3.6× a usual day'],
  price: '12.5',
  move: '−1.39%',
  up: false,
  ny: false,
  way: null,
  face: [null, id.slice(0, 2)],
});
/** The markets of this moment, as the app sends them once it has read them. */
const TOLD: Told = {
  four: [],
  today: {
    rose: 9,
    fell: 100,
    under: [],
    tiles: [one('AA'), one('BB'), one('CC')],
    busy: [one('BB'), one('CC'), one('AA')],
    odd: [one('CC', '<img src=x>'), one('AA', 'Gold'), one('BB')],
    star: 'AA',
    says: 'Gold is down 1.39%. That’s 3.6 times its usual day.',
  },
};
const reads = (told: Told = TOLD) => dispatchEvent(new CustomEvent('phone-around:prices', { detail: told }));
/** On to page `n` with the button that stands there. */
const goes = (n: number) => {
  for (let i = 0; i < n; i += 1) press('.main');
  expect(host()!.dataset['page']).toBe(String(n));
};

// The phone welcome must ship alone. Check its words against Home without loading Home in the guide.
it('names the same contracts as Home before the app loads', async () => {
  await opens();
  expect(host()!.querySelector('.pa-hello p')?.textContent).toBe(WELCOME);
});

// Catches: somebody new who is caught in the pictures. Every way out has to end at an app that hears the hand again, also when the app never came.
it.each([
  ['Skip on the welcome', 0, '[data-do=skip]', false],
  ['Skip on the first picture', 1, '[data-do=skip]', false],
  ['Skip on the second', 2, '[data-do=skip]', false],
  ['Skip on the last', 3, '[data-do=skip]', true],
  ['Open Markets at the end', 3, '.pa-foot .main', true],
] as const)('%s reaches the app', async (_what, page, out, unusual) => {
  await opens();
  reads();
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
  reads();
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

// Catches: made-up markets, in a picture that says it shows those of this moment. Without true ones there is no such picture, and the way out stays short.
it('shows the markets of this moment, and leaves that picture out when nobody can read them', async () => {
  await opens();
  goes(2);
  expect(host()!.textContent).not.toMatch(/ rose/);
  await vi.advanceTimersByTimeAsync(9_000);
  expect(host()!.classList.contains('short')).toBe(true);
  expect(host()!.querySelector('.pa-foot .main')!.textContent).toBe('Open Markets');
  root().innerHTML = MARKETS;
  press('.pa-foot .main');
  await vi.advanceTimersByTimeAsync(2_000);
  expect(host()).toBeNull();
  expect(told).toContainEqual({ is: 'leaves', unusual: false });

  sessionStorage.clear();
  await opens();
  goes(2);
  reads();
  press('.main');
  expect(host()!.dataset['page']).toBe('3');
  expect(host()!.querySelector('.pa-words .on')!.textContent).toContain(TOLD.today!.says);
  expect(host()!.querySelector('.star')!.textContent).toContain('Gold');
  // A market's name is letters and nothing else.
  expect(host()!.querySelector('.by-odd img')).toBeNull();
  // And it goes on with them.
  reads({ ...TOLD, today: { ...TOLD.today!, odd: TOLD.today!.odd.map((m) => ({ ...m, price: '12.6' })) } });
  expect(host()!.querySelector('.star .end')!.textContent).toContain('12.6');
});

// Catches: a sentence that isn't true of the market it is about, and a coin nobody knows told of as if everybody did.
it('tells of one that people know, and says what the other ones are', async () => {
  const { starOf, saysTrue } = await import('./live');
  const asset = (id: string, name: string | null, group: Asset['group'] = 'crypto'): Asset => ({
    id,
    symbol: id,
    name,
    group,
    main: id,
    markets: [id],
    own: null,
    future: null,
    about: null,
  });
  const all = [
    asset('BIG', 'BIG'),
    asset('GOLD', 'Gold', 'metal'),
    asset('LONG', 'A name that is far too long for two lines', 'stock'),
    ...Array.from({ length: 60 }, (_, i) => asset(`M${i}`, `Market ${i}`)),
    asset('TINY', 'Tiny Coin'),
  ];
  const is = (moves: Record<string, [move: string, times: string]>): Read => ({
    assets: all,
    markets: [],
    ways: {},
    moved: null,
    place: () => '',
    quotes: Object.fromEntries(all.map((a) => [a.id, { mark: '1', change24h: moves[a.id]?.[0] ?? '0.01' } as Quote])),
    board: {
      rows: Object.fromEntries(
        all.map((a, i) => [a.id, { counts: true, volume: String(9_000_000 - i * 1_000), times: moves[a.id]?.[1] ?? '1.5' } as Figures]),
      ),
      groups: [],
    },
  });
  const by = (...ids: string[]) => ids.map((id) => all.find((a) => a.id === id)!);
  const fell = is({ GOLD: ['-0.0139', '3.64'], BIG: ['0.1455', '6.1'], TINY: ['0.2', '5'] });
  expect(starOf(fell, by('TINY', 'BIG', 'GOLD'))?.id).toBe('GOLD');
  expect(saysTrue(fell, by('GOLD')[0]!)).toBe('Gold is down 1.39%. That’s 3.6 times its usual day.');
  // Nobody among the first is known: then the very first, and what it is.
  expect(starOf(fell, by('TINY', 'BIG', 'M58', 'GOLD'))?.id).toBe('TINY');
  expect(saysTrue(fell, by('TINY')[0]!)).toBe('Tiny Coin, a coin, is up 20.00%. That’s 5.0 times its usual day.');
  expect(saysTrue(fell, by('LONG')[0]!)).toBe('LONG is up 1.00%. That’s 1.5 times its usual day.');
  // A US share counts from New York's close, as Markets does, and says so.
  const { newYork } = await import('../../base/sessions');
  const share = asset('LONG', 'Long Share', 'stock'),
    closed = { mark: '1', change24h: '0.03', sinceClose: { move: '0.082', at: newYork().close } } as Quote;
  expect(saysTrue({ ...fell, quotes: { ...fell.quotes, LONG: closed } }, share)).toBe(
    'Long Share is up 8.20% since New York closed. That’s 1.5 times its usual day.',
  );
  // One that stands still, or does what it always does, is nothing to tell of.
  expect(starOf(is({ GOLD: ['0', '3'], BIG: ['0.01', '0.9'] }), by('GOLD', 'BIG'))).toBeNull();
});

// Catches: the last picture standing there with prices of a minute ago, while the Markets it opens have gone on.
it('hears of prices until they leave, also when its last picture rests', async () => {
  vi.resetModules();
  const { phoneAround } = await import('../../base/phone-around');
  const says = (detail: object) => dispatchEvent(new CustomEvent('phone-around', { detail }));
  expect(phoneAround.asks({ pathname: '/', search: '?around', hash: '' })).toBe(true);
  phoneAround.begin(false);
  says({ is: 'page', page: 3 });
  says({ is: 'ready' });
  expect([phoneAround.lies(), phoneAround.stands()]).toEqual([false, true]);
  says({ is: 'leaves', unusual: true });
  expect(phoneAround.stands()).toBe(false);
  phoneAround.over();
});

// Catches: a figure that doesn't add up with the one beside it, at any moment of the pictures.
it('adds up at every step', async () => {
  const { accountAt, orderAt, tradeAt, TRADES, STOP_LOW, STOP_FIRST, FALL } = await import('./figures');
  for (let i = 0; i <= FALL * 1_000; i += 1) {
    const now = accountAt(-i / 1_000);
    expect(now.trades + now.coins).toBe(now.all);
    expect(now.worth - now.all).toBe(accountAt(0).worth);
    expect(TRADES.reduce((sum, one) => sum + tradeAt(one, -i / 1_000).result, 0)).toBe(now.open);
  }
  for (let stop = STOP_LOW; stop <= STOP_FIRST; stop += 1) expect(orderAt(stop).loss).toBe(-10_000);
});
