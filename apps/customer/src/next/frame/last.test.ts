// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FRAME } from '../base/first-picture';
import { sizeAhead } from '../base/size';
import first from './first';
import last, { shape, type Shown } from './last';
import { sign } from './sign';

const ANN = '0f6c1c5e-0000-4000-8000-00000000000a',
  BEN = '0f6c1c5e-0000-4000-8000-00000000000b';
const nameOf = (who: string | null) => `intafaced.next.${who ?? 'visitor'}.last-picture`;
const kept = (who: string | null, is: Partial<Shown> = {}) => {
  const one: Shown = {
    at: Date.now() - 60_000,
    sign: sign(who),
    market: 'BTC-PERP',
    boxes: [
      { is: 'account1', at: [0, 0.1, 0.2, 0.3], words: 40 },
      { is: 'book1', at: [0.5, 0.1, 0.2, 0.3], words: 100 },
    ],
    foot: [0, 0.97, 1, 0.03],
    in: ['store', `/last-picture/${who ?? 'nobody'}`],
    ...is,
  };
  localStorage.setItem(nameOf(who), JSON.stringify(one));
};
/** Files that aren't there any more. */
const gone = new Set<string>();
const picture = () => document.getElementById(FRAME)?.shadowRoot?.querySelector('img') ?? null;
const turn = () => vi.advanceTimersByTimeAsync(5);
/** Opens the page. What it returns is the server saying who this is. */
const open = () => {
  document.getElementById(FRAME)?.remove();
  document.body.innerHTML = '<div id="root"></div>';
  const asked: { tell?: (userId: string | null) => void } = {};
  first({ sheets: [], asked, last: '/last.js', version: 'one' });
  last(window.__ifcFrame!);
  return async (userId: string | null) => {
    asked.tell!(userId);
    await turn();
  };
};
const box = (is: string, words: number, at = is === 'account1' ? [0, 0.1, 0.2, 0.3] : [0.5, 0.1, 0.2, 0.3]) =>
  `<div class="box" data-box="${is}" data-at="${at.join()}"><div class="boxHost"><section class="panel">${'7'.repeat(words)}</section></div></div>`;
/** The real desk comes. */
const stand = async (inside: string) => {
  document.getElementById('root')!.innerHTML = `<div class="summit">${inside}</div>`;
  await turn();
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', (draw: () => void) => draw());
  for (const side of ['clientWidth', 'clientHeight'])
    Object.defineProperty(HTMLElement.prototype, side, { configurable: true, get: () => 900 });
  HTMLImageElement.prototype.decode = () => Promise.resolve();
  // The browser's own store: what lies there is its name here.
  vi.stubGlobal('caches', { match: (file: string) => Promise.resolve(gone.has(file) ? undefined : { blob: () => Promise.resolve(file) }) });
  vi.spyOn(URL, 'createObjectURL').mockImplementation((file) => `blob:${String(file)}`);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const [x = 0, y = 0, w = 0, h = 0] = (this.getAttribute('data-at') ?? '').split(',').map(Number);
    return new DOMRect(x * innerWidth, y * innerHeight, w * innerWidth, h * innerHeight);
  });
  localStorage.clear();
  sessionStorage.clear();
  gone.clear();
  sizeAhead('desk');
  localStorage.setItem(`intafaced.next.${ANN}.last-seen`, '{}');
});
afterEach(() => {
  document.getElementById(FRAME)?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Catches: somebody's screen before the server has said that it is them, or in front of somebody else or of nobody.
it('shows a person their last screen once the server has said that it is them, and nobody else', async () => {
  kept(ANN);
  let said = open();
  await turn();
  expect(picture()).toBeNull();
  await said(ANN);
  expect(picture()?.src).toContain(ANN);

  for (const other of [BEN, null]) {
    said = open();
    await said(other);
    expect(picture()).toBeNull();
  }
  // Each has their own.
  kept(BEN);
  said = open();
  await said(BEN);
  expect(picture()?.src).toContain(BEN);
});

// Catches: a picture of another desk, another market or another window, of last month, and amounts that somebody hid.
it.each<[string, Partial<Shown>, (() => void)?]>([
  ['another desk', { sign: 'x' }],
  ['another market', { market: 'ETH-PERP' }],
  ['last month', { at: Date.now() - 30 * 24 * 3_600_000 }],
  ['a hidden sum', {}, () => localStorage.setItem('intafaced.customer.view.v1', '{"theme":"dark","hideBalances":true}')],
  ['a sign-out in another tab', {}, () => localStorage.removeItem(nameOf(ANN))],
  ['another account in another tab', {}, () => kept(ANN, { in: ['store', '/last-picture/copy'] })],
])('shows none of %s', async (_, is, change) => {
  kept(ANN, is);
  const said = open();
  change?.();
  await said(ANN);
  expect(picture()).toBeNull();
});

it('goes on without one when the browser has thrown the file away', async () => {
  kept(ANN);
  gone.add(`/last-picture/${ANN}`);
  await open()(ANN);
  expect(picture()).toBeNull();
  expect(document.getElementById(FRAME)).not.toBeNull();
});

// Catches: old figures that stay over live ones, a live box that is covered because the picture is of another place, and a foot that says nothing of their age.
it('goes box by box as each real one is as full, and the foot last', async () => {
  kept(ANN);
  await open()(ANN);
  await stand(box('account1', 10) + box('book1', 0));
  const spot = (at: Shown['foot']) => shape([at]).slice('polygon('.length, -1);
  expect(picture()!.style.clipPath).toContain(spot([0, 0.1, 0.2, 0.3]));
  expect(picture()!.style.clipPath).toContain(spot([0.5, 0.1, 0.2, 0.3]));
  const account = document.querySelector('[data-box=account1] .panel')!;
  account.innerHTML = `${'7'.repeat(40)}<span class="muted">Reading…</span>`;
  await vi.advanceTimersByTimeAsync(60);
  expect(picture()!.style.clipPath).toContain(spot([0, 0.1, 0.2, 0.3]));
  account.textContent = '7'.repeat(40);
  await vi.advanceTimersByTimeAsync(60);
  expect(picture()!.style.clipPath).not.toContain(spot([0, 0.1, 0.2, 0.3]));
  expect(picture()!.style.clipPath).toContain(spot([0, 0.97, 1, 0.03]));
  document.querySelector('[data-box=book1] .panel')!.textContent = '7'.repeat(90);
  await vi.advanceTimersByTimeAsync(60);
  expect(picture()).toBeNull();

  await open()(ANN);
  await stand(box('account1', 0, [0.3, 0.3, 0.2, 0.3]) + box('book1', 0));
  expect(picture()!.style.clipPath).not.toContain(spot([0, 0.1, 0.2, 0.3]));
  // A box that has less to say today doesn't stay covered.
  await vi.advanceTimersByTimeAsync(2_100);
  expect(picture()).toBeNull();
});

// Catches: a press on an old price that reaches the desk behind it. A browser looks for what a finger pressed only once it is lifted, so a picture that is
// gone by then lets "Close all" of the real desk be pressed. Seen in Chromium with real touches.
it('goes out of sight with the first press, and stays under the finger until that is over', async () => {
  const press = (what: string, on: EventTarget = document.getElementById(FRAME)!) =>
      on.dispatchEvent(new Event(what, { bubbles: true, composed: true })),
    comes = () => stand(box('account1', 0) + box('book1', 0)),
    unseen = () => picture()!.style.opacity === '0' && picture()!.style.clipPath === 'none' && picture()!.style.pointerEvents === 'auto';
  kept(ANN);
  await open()(ANN);
  await comes();
  press('pointerdown');
  await vi.advanceTimersByTimeAsync(400);
  expect(unseen()).toBe(true);
  press('pointerup');
  await vi.advanceTimersByTimeAsync(300);
  expect(unseen()).toBe(true);
  press('click');
  await vi.advanceTimersByTimeAsync(60);
  expect(picture()).toBeNull();

  // A finger that pushes the page presses nothing, and one that was lifted elsewhere neither.
  for (const [end, ms] of [
    ['pointercancel', 60],
    ['pointerup', 600],
  ] as const) {
    await open()(ANN);
    await comes();
    press('pointerdown');
    press(end);
    await vi.advanceTimersByTimeAsync(ms);
    expect(picture()).toBeNull();
  }

  // It went down before the real desk stood, and that is full at once.
  await open()(ANN);
  press('pointerdown');
  await stand(box('account1', 40) + box('book1', 100));
  await vi.advanceTimersByTimeAsync(200);
  expect(unseen()).toBe(true);
  press('pointerup');
  press('click');
  await vi.advanceTimersByTimeAsync(60);
  expect(picture()).toBeNull();

  // Beside what is left of it lies the real desk, and that is pressed.
  await open()(ANN);
  await comes();
  press('pointerdown', document.querySelector('.panel')!);
  expect(picture()).toBeNull();
});

// Catches: a review or a menu under an old picture.
it('goes under whatever opens', async () => {
  kept(ANN);
  await open()(ANN);
  // Closed menus always lie in the desk.
  await stand(box('account1', 0) + box('book1', 0) + '<div popover role="dialog"></div><dialog></dialog>');
  await vi.advanceTimersByTimeAsync(60);
  expect(picture()).not.toBeNull();
  document.querySelector('dialog')!.setAttribute('open', '');
  await vi.advanceTimersByTimeAsync(60);
  expect(picture()).toBeNull();
});
