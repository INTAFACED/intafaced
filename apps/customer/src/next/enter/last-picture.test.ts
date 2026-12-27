// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fromFilm, LAST, lastPicture, piecesOf, readLast, STANDS } from './last-picture';
import type { Part, Stage } from './load';

const PICTURE = 'data:image/webp;base64,AAAA',
  part = (it: Partial<Part>): Part => ({
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    round: 0,
    bare: false,
    rows: [],
    mid: 0,
    swept: false,
    candles: null,
    turn: 0,
    far: 0,
    fromChart: 0,
    main: false,
    ...it,
  });
const said = (it: object): string => JSON.stringify({ id: 'me', w: 100, h: 60, picture: PICTURE, price: [40, 20], ...it });

// Catches: a picture from anywhere but the film, for another page or another size of the window, or one that isn't a picture at all.
test('only a picture of the film that was made for this page is read', () => {
  expect(readLast(said({}), 'me', 100, 60)).toEqual({ w: 100, h: 60, picture: PICTURE, price: [40, 20] });
  for (const wrong of [
    { id: 'you' },
    { w: 101 },
    { h: 59 },
    { picture: 'https://elsewhere.example/a.webp' },
    { picture: 'data:image/svg+xml;base64,AAAA' },
    { picture: 7 },
    { price: [40] },
    { price: [-1, 5] },
    { price: ['40', '20'] },
  ])
    expect(readLast(said(wrong), 'me', 100, 60), JSON.stringify(wrong)).toBeNull();
  for (const none of [null, '', 'null', '{', '[]']) expect(readLast(none, 'me', 100, 60)).toBeNull();
  const at = 'https://app.example';
  expect(fromFilm(`${at}/film/`, at)).toBe(true);
  expect(fromFilm(`${at}/film/try/index.html`, at)).toBe(true);
  for (const other of ['', `${at}/`, `${at}/trade/futures?from=/film/`, 'https://elsewhere.example/film/'])
    expect(fromFilm(other, at), other).toBe(false);
});

// Catches: a spot of the film's picture that never goes, and one that shows two pictures at once.
test('every dot of the window comes through exactly once, and the last price first', () => {
  const s: Stage = {
    w: 100,
    h: 60,
    k: 1,
    door: { x: 0, y: 0, w: 0, h: 0 },
    parts: [
      part({ x: 4, y: 8, w: 52, h: 40, swept: true, candles: { end: 44, step: 5 } }),
      part({ x: 60, y: 8, w: 36, h: 44 }),
      part({ x: 0, y: 0, w: 100, h: 5, bare: true }),
    ],
  };
  const all = piecesOf(
      s,
      [
        [70, 14],
        [90, 14],
        [70, 24],
        [70, 36],
      ],
      [44, 20],
    ),
    times = new Uint8Array(100 * 60);
  for (const one of all) for (let y = one.y; y < one.y + one.h; y++) for (let x = one.x; x < one.x + one.w; x++) times[y * 100 + x]! += 1;
  expect(new Set(times)).toEqual(new Set([1]));
  const near = all.toSorted((a, b) => a.far - b.far)[0]!;
  expect([near.x <= 44 && near.x + near.w >= 44, near.h]).toEqual([true, 40]);
  expect(Math.max(...all.map((one) => one.far))).toBe(1);
  // A list goes line by line, cut halfway between two of them.
  expect(all.filter((one) => one.x === 60 && one.w === 36).map((one) => [one.y, one.h])).toEqual([
    [8, 11],
    [19, 11],
    [30, 22],
  ]);
});

let ahead = false,
  heard: string[] = [];
const chart = document.createElement('canvas');
for (const type of ['pointerdown', 'mousedown', 'click', 'wheel', 'keydown']) document.addEventListener(type, () => heard.push(type));
const sheet = (): HTMLElement | null => document.querySelector('body > [aria-hidden=true]');
const does = (type: string, x = 5, y = 5): Event => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(e, 'isTrusted', { value: true });
  chart.dispatchEvent(e);
  return e;
};
const word = (): { id: string; w: number; h: number; has: boolean } =>
  JSON.parse(localStorage.getItem(STANDS) ?? 'null') as ReturnType<typeof word>;
/** The film lays its picture down, and this page hears of it as of anything another page writes. */
async function lays(it: object = {}): Promise<void> {
  const { id, w, h } = word();
  const newValue = JSON.stringify({ id, w, h, picture: PICTURE, price: [40, 20], ...it });
  localStorage.setItem(LAST, newValue);
  window.dispatchEvent(Object.assign(new Event('storage'), { key: LAST, newValue }));
  await vi.advanceTimersByTimeAsync(1);
}
const opens = (): void => {
  ahead = false;
  document.dispatchEvent(new Event('prerenderingchange'));
};
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['performance', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  heard = [];
  ahead = true;
  localStorage.clear();
  Object.defineProperty(document, 'prerendering', { configurable: true, get: () => ahead });
  vi.spyOn(document, 'referrer', 'get').mockReturnValue(`${location.origin}/film/`);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(50);
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 60));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn(), clearRect: vi.fn() } as never);
  vi.stubGlobal(
    'Image',
    class {
      src = '';
      naturalWidth = Math.ceil(innerWidth);
      naturalHeight = Math.ceil(innerHeight);
      decode = async (): Promise<void> => undefined;
    },
  );
  document.body.innerHTML =
    '<div class="summit"><div class="box" data-box="chart1"><div class="panel"></div></div><div class="box" data-box="book1"><div class="panel">1</div></div><div class="box" data-box="ticket1"><div class="panel">2</div></div></div>';
  document.querySelector('.panel')!.append(chart);
  (await import('../base/first-picture')).letSee();
});
afterEach(() => {
  vi.advanceTimersByTime(5_000);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (chart as { candles?: unknown }).candles;
});

// Catches: anything at all that changes for somebody who doesn't come from the film, or whose browser opens nothing out of sight.
test('for everybody else nothing happens', async () => {
  const listens = vi.spyOn(window, 'addEventListener'),
    keeps = vi.spyOn(Storage.prototype, 'setItem');
  ahead = false;
  lastPicture();
  ahead = true;
  vi.spyOn(document, 'referrer', 'get').mockReturnValue(`${location.origin}/`);
  lastPicture();
  await vi.advanceTimersByTimeAsync(3_000);
  opens();
  expect([listens.mock.calls.length, keeps.mock.calls.length, sheet()]).toEqual([0, 0, null]);
});

// Catches: the film is told that its picture is held while it isn't, a picture that stays for the next visit, and a desk that stays covered.
test('it says where the desk stands, holds the picture once, and opens on the desk', async () => {
  lastPicture();
  await vi.advanceTimersByTimeAsync(400);
  expect(word()).toMatchObject({ has: false, w: innerWidth, h: innerHeight });
  await lays({ id: 'another page' });
  expect(word().has).toBe(false);
  await lays();
  expect([word().has, localStorage.getItem(LAST)]).toEqual([true, null]);
  expect(sheet()).toBeNull();
  opens();
  expect([sheet()?.style.pointerEvents, localStorage.getItem(STANDS)]).toEqual(['none', null]);
  // It waits until the chart below is drawn.
  vi.advanceTimersByTime(600);
  expect(sheet()).not.toBeNull();
  Object.assign(chart, { candles: { last: 30, step: 5 } });
  vi.advanceTimersByTime(700);
  expect(sheet()).toBeNull();
});
test('a chart that never comes holds the desk back for two seconds at most', async () => {
  lastPicture();
  await vi.advanceTimersByTimeAsync(400);
  await lays();
  opens();
  vi.advanceTimersByTime(2_100);
  expect(sheet()).toBeNull();
});

// Catches: a picture that lies on a desk somebody already uses, and a press on something nobody can see yet.
test('the first key, scroll or press ends the picture, and a press on the picture presses nothing', async () => {
  for (const type of ['keydown', 'wheel', 'pointerdown']) {
    ahead = true;
    lastPicture();
    await vi.advanceTimersByTimeAsync(400);
    await lays();
    opens();
    expect(sheet(), type).not.toBeNull();
    heard = [];
    does(type);
    if (type === 'pointerdown') ['mousedown', 'click'].forEach((one) => does(one));
    expect([sheet(), heard], type).toEqual([null, type === 'pointerdown' ? [] : [type]]);
    vi.advanceTimersByTime(1_000);
    heard = [];
    for (const one of ['pointerdown', 'mousedown', 'click']) does(one);
    expect(heard, type).toEqual(['pointerdown', 'mousedown', 'click']);
  }
});

// Catches: a picture that can't be read or whose window changed lies over the desk all the same.
test('if anything goes wrong there is only the desk', async () => {
  lastPicture();
  await vi.advanceTimersByTimeAsync(400);
  vi.stubGlobal(
    'Image',
    class {
      src = '';
      decode = (): Promise<void> => Promise.reject(new Error('no picture'));
    },
  );
  await lays();
  expect(word().has).toBe(false);
  opens();
  expect(sheet()).toBeNull();
});
