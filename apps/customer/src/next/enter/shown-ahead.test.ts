// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SHOWS } from '../base/film-picture';
import { ASKS, fromFilm, settled, showAhead, type Shows } from './shown-ahead';

// Catches: a picture of somebody's desk that is made for any other page than the film of this very address.
test('only the film on this address is shown anything', () => {
  const at = 'https://app.example';
  for (const film of [`${at}/film/`, `${at}/film/try/index.html`]) expect(fromFilm(film, at), film).toBe(true);
  for (const other of ['', `${at}/`, `${at}/trade/futures?from=/film/`, `${at}/films/`, 'https://elsewhere.example/film/'])
    expect(fromFilm(other, at), other).toBe(false);
});

// Catches: menus that only show under a mouse stand open in the picture, because a picture has none.
test('what the browser says about mouse, window and wishes is written into the look', () => {
  const css =
      '@media (hover: hover) and (min-width: 900px){a{opacity:0}}@media(prefers-reduced-motion:reduce){b{top:0}}c{top:calc(3vw + .5dvh + 9px)}:root{--a:1}',
    is = settled(css, (query) => query === '(hover: hover) and (min-width: 900px)', 2);
  expect(is).toBe('@media all{a{opacity:0}}@media not all{b{top:0}}c{top:calc(1.5vw + 0.25dvh + 9px)}:is(:root, html){--a:1}');
});

let ahead = false,
  drawing: Promise<void> = Promise.resolve(),
  made: Blob[] = [],
  gone: string[] = [],
  drawn: string[] = [];
const said = (): Shows | null => JSON.parse(localStorage.getItem(SHOWS) ?? 'null') as Shows | null;
/** Another tab, or the film, changes something that every page of this browser can read. */
const elsewhere = (key: string, newValue: string | null): void => {
  if (newValue === null) localStorage.removeItem(key);
  window.dispatchEvent(Object.assign(new Event('storage'), { key, newValue }));
};
const opens = (): void => {
  ahead = false;
  document.dispatchEvent(new Event('prerenderingchange'));
};
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout'] });
  ahead = true;
  drawing = Promise.resolve();
  [made, gone, drawn] = [[], [], []];
  localStorage.clear();
  localStorage.setItem(ASKS, '');
  Object.defineProperty(document, 'prerendering', { configurable: true, get: () => ahead });
  Object.defineProperty(document, 'fonts', { configurable: true, value: [] });
  vi.spyOn(document, 'referrer', 'get').mockReturnValue(`${location.origin}/film/`);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(50);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AAAA');
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    drawImage: vi.fn(),
    getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
  } as never);
  vi.spyOn(URL, 'createObjectURL').mockImplementation((it) => `blob:${made.push(it as Blob)}`);
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((at) => void gone.push(at));
  vi.stubGlobal(
    'Image',
    class {
      set src(it: string) {
        drawn.push(decodeURIComponent(it));
      }
      decode = (): Promise<void> => drawing;
    },
  );
  document.body.innerHTML = `<div class="summit">${['chart1', 'book1', 'account1'].map((name) => `<div class="box" data-box="${name}"><div class="panel">${name === 'account1' ? 'My $1,234.56' : ''}</div></div>`).join('')}<input type="password" value="hidden word"></div>`;
  document.querySelector('.panel')!.append(Object.assign(document.createElement('canvas'), { candles: { last: 30, step: 5, price: 12 } }));
  (await import('../base/first-picture')).letSee();
});
afterEach(() => {
  opens();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// Catches: anything at all that changes for somebody who doesn't come from the film, whose browser opens nothing out of sight, or whose film asked for no picture.
test('for everybody else nothing happens', async () => {
  const listens = vi.spyOn(window, 'addEventListener'),
    referrer = vi.spyOn(document, 'referrer', 'get');
  ahead = false;
  showAhead();
  ahead = true;
  referrer.mockReturnValue(`${location.origin}/`);
  showAhead();
  referrer.mockReturnValue(`${location.origin}/film/`);
  localStorage.removeItem(ASKS);
  showAhead();
  await vi.advanceTimersByTimeAsync(5_000);
  expect([listens.mock.calls.length, made.length, localStorage.length]).toEqual([0, 0, 0]);
});

// Catches: somebody's account written down anywhere, or a picture of it that is still there once the desk is seen.
test('the picture lives in memory only, and is gone once the desk is seen', async () => {
  showAhead();
  await vi.advanceTimersByTimeAsync(1_000);
  expect([made.length, made[0]?.type, said()?.n, said()?.boxes.length]).toEqual([1, 'image/bmp', 1, 3]);
  expect(drawn[0]).toContain('My $1,234.56');
  expect(drawn[0]).not.toContain('hidden word');
  const kept = Object.values({ ...localStorage, ...sessionStorage }).join();
  expect(kept).not.toMatch(/1,234|data:|My /);
  // A newer one takes its place when the film asks, and only for this page.
  for (const id of ['another page', said()!.id]) elsewhere(ASKS, id);
  await vi.advanceTimersByTimeAsync(3_000);
  expect([made.length, said()?.n, gone]).toEqual([2, 2, ['blob:1']]);
  opens();
  expect([gone, said()]).toEqual([['blob:1', 'blob:2'], null]);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(made.length).toBe(2);
});

// Catches: the film lands on a desk that is still loading.
test('a desk that still waits for something is not shown, but the film hears that it comes', async () => {
  const canvas = document.querySelector('canvas') as HTMLCanvasElement & { candles?: unknown };
  delete canvas.candles;
  showAhead();
  await vi.advanceTimersByTimeAsync(2_000);
  expect(said()).toEqual({ id: expect.any(String), n: 0 });
  canvas.candles = { last: 30, step: 5, price: 12 };
  document.querySelector('.panel')!.insertAdjacentHTML('beforeend', '<div class="pending" role="status">Loading</div>');
  await vi.advanceTimersByTimeAsync(2_000);
  expect(said()).toEqual({ id: expect.any(String), n: 0 });
  document.querySelector('.pending')!.remove();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(said()?.n).toBe(1);
});

// Catches: somebody signs out or hides their amounts in another tab, and the next one at the film sees that desk all the same.
test('taken away in another tab, the picture is gone for good, and so is one that is being made', async () => {
  showAhead();
  await vi.advanceTimersByTimeAsync(1_000);
  const { id } = said()!;
  let done = (): void => undefined;
  drawing = new Promise((ready) => (done = ready));
  elsewhere(ASKS, id);
  await vi.advanceTimersByTimeAsync(1_000);
  expect(drawn.length).toBe(2);
  elsewhere(SHOWS, null);
  expect(gone).toEqual(['blob:1']);
  done();
  elsewhere(ASKS, id);
  await vi.advanceTimersByTimeAsync(5_000);
  expect([made.length, drawn.length, said()]).toEqual([1, 2, null]);
});

// Catches: the film lands on prices from a while ago because the newer picture didn't come, or on a desk that is loading again.
test('a newer picture is made of a whole desk only, and one that fails takes the old one away', async () => {
  showAhead();
  await vi.advanceTimersByTimeAsync(1_000);
  const { id } = said()!;
  document.querySelector('.panel')!.insertAdjacentHTML('beforeend', '<div class="pending" role="status">Loading</div>');
  elsewhere(ASKS, id);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(said()?.n).toBe(1);
  document.querySelector('.pending')!.remove();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(said()?.n).toBe(2);
  drawing = Promise.reject(new Error('not drawn'));
  drawing.catch(() => undefined);
  elsewhere(ASKS, id);
  await vi.advanceTimersByTimeAsync(3_000);
  expect(said()).toEqual({ id, n: 2 });
  expect(gone.sort()).toEqual(['blob:1', 'blob:2']);
});
