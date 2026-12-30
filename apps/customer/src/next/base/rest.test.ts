// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { layOutHidden, leaving, restHidden, seen, timesTo, wake } from './rest';

const rooms = () => ({
  desk: document.querySelector<HTMLElement>('.summit')!,
  frame: document.querySelector<HTMLElement>('.thisTime')!,
  panel: document.querySelector<HTMLElement>('.front .panel')!,
  behind: document.querySelector<HTMLElement>('.behind .panel')!,
  home: document.querySelector<HTMLElement>('.glass')!,
  room: document.querySelector<HTMLElement>('.glass > main')!,
});
const plain = (html: string): string => html.replaceAll(/ style=""|;(?=")/g, '');
/** As React's `Activity` hides and shows. */
const hide = (...all: HTMLElement[]) => all.forEach((el) => el.style.setProperty('display', 'none', 'important'));
const show = (...all: HTMLElement[]) => all.forEach((el) => (el.style.display = ''));
const page = (size: number) => {
  document.body.style.zoom = String(size);
  window.dispatchEvent(new Event('resize'));
};

beforeEach(() => {
  // This page's styles don't know `revert-layer`, only `revert`.
  const real = CSSStyleDeclaration.prototype.setProperty;
  vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty').mockImplementation(function (this: CSSStyleDeclaration, name, value, priority) {
    real.call(this, name, value === 'revert-layer' ? 'revert' : value, priority);
  });
  vi.stubGlobal('CSS', { supports: () => true });
  document.body.innerHTML = `<div id="root"><div class="thisTime"><div class="summit" style="--px: 1px">
    <div class="box front"><div class="boxHost"><div class="panel"></div></div></div>
    <div class="box behind" hidden><div class="boxHost"><div class="panel" style="display: none !important"></div></div></div>
  </div></div><canvas class="pool"></canvas><div class="glass"><main style="display: none !important"></main></div></div>`;
  page(0.84);
});
afterEach(() => {
  wake('');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.body.removeAttribute('style');
});
/** The desk leaves, Home comes. */
function goHome(): void {
  const { frame, panel, home } = rooms();
  leaving();
  page(1);
  hide(frame, panel);
  show(home);
  wake('home');
  restHidden();
}

// Catches: a room that nobody sees was taken out of the picture, so the way back styled and laid out all of its 1,400 parts in the middle of the press.
it('the room that goes is skipped and not forgotten, at the size it was drawn at', () => {
  const { desk, frame, panel, behind, home } = rooms();
  hide(home);
  goHome();
  expect(desk.hasAttribute('data-rests')).toBe(true);
  expect([frame.style.display, panel.style.display]).toEqual(['revert', 'revert']);
  // A tab behind another one stays as the app hid it.
  expect(behind.style.display).toBe('none');
  expect([desk.style.zoom, desk.style.getPropertyValue('--vw')]).toEqual(['0.84', 'calc(1vw / 0.84)']);
  expect(home.hasAttribute('data-rests')).toBe(false);
});

// Catches: the desk came back a size too small, deaf, or with a part on it that the app still hides.
it('stands again as the app shows it, and nothing of its rest is left on it', async () => {
  const { desk, frame, panel, home } = rooms(),
    before = desk.outerHTML;
  hide(home);
  goHome();
  leaving();
  page(0.84);
  expect([home.style.zoom, home.style.getPropertyValue('--vw')]).toEqual([String(timesTo(1, 0.84)), 'calc(1vw / 1)']);
  hide(home);
  show(frame);
  // The app shows the desk, and goes on hiding what was written into this box.
  wake('desk');
  restHidden();
  expect([frame.style.display, panel.style.display]).toEqual(['', 'none']);
  show(panel);
  expect(plain(desk.outerHTML)).toBe(plain(before));
  expect(home.hasAttribute('data-rests')).toBe(true);
});

// Catches: the app worked on a room behind the other one and hid it once more, and from then on the browser had forgotten it.
it('goes on resting when the app hides it once more', async () => {
  const { frame, home } = rooms();
  hide(home);
  goHome();
  hide(frame);
  await vi.waitFor(() => expect(frame.style.display).toBe('revert'));
});

// Catches: back on a desk where a recorded trade was open, "Back to live" led to an empty desk that took no press.
it('what the desk itself hides, such as the desk of now behind a recorded hour, stands as soon as it is shown', () => {
  const { desk, frame, home } = rooms();
  hide(home);
  goHome();
  leaving();
  page(0.84);
  hide(home);
  // The recorded hour goes on: the app doesn't touch the desk of now.
  wake('desk');
  restHidden();
  expect([frame.style.display, desk.hasAttribute('data-rests')]).toEqual(['none', false]);
  layOutHidden(1);
  show(frame);
  expect([frame.style.display, desk.hasAttribute('data-rests'), desk.style.zoom]).toEqual(['', false, '']);
  expect(home.hasAttribute('data-rests')).toBe(true);
});

// Catches: the same empty desk, had anything else ever shown a room without anybody going from one to the other.
it('a room that rests stands as soon as the app shows it, whoever asked for it', async () => {
  const { desk, frame, home } = rooms();
  hide(home);
  goHome();
  expect(desk.hasAttribute('data-rests')).toBe(true);
  show(frame);
  await vi.waitFor(() => expect([frame.style.display, desk.hasAttribute('data-rests')]).toEqual(['', false]));
});

// Catches: "/" on the desk went to a list on Home that nobody saw, and Enter to an order ticket behind Home.
it('nothing in a room that rests counts as seen', () => {
  const { desk, home, panel } = rooms();
  hide(home);
  for (const el of [panel, home])
    vi.spyOn(el, 'getClientRects').mockReturnValue(Object.assign([new DOMRect(0, 0, 9, 9)], { item: () => null }));
  expect(seen(panel)).toBe(true);
  goHome();
  expect([seen(desk), seen(panel), seen(home)]).toEqual([false, false, true]);
});

// Catches: the first way to a room that was built ahead still paid for all of it.
it('a room that has never stood is laid out once, at the size it will have', () => {
  const { home } = rooms(),
    bar = document.createElement('header');
  home.prepend(bar);
  hide(home);
  const asked = vi.spyOn(bar, 'getBoundingClientRect');
  layOutHidden(1);
  expect([asked.mock.calls.length, home.hasAttribute('data-rests'), Number(home.style.zoom)]).toEqual([1, true, timesTo(1, 0.84)]);
  // The rooms beside it stay hidden.
  expect(rooms().room.style.display).toBe('none');
});

// Catches: 0.84 times 1.190476 is not 1 to a browser, which counts in single precision. It then took Home for a new size and worked all of it out anew.
it.each([
  [1, 0.84],
  [1, 0.76],
  [0.84, 1],
  [0.76, 1],
  [0.84, 1.02],
  [1.6, 0.5],
])('%d on a page drawn at %d is exactly that size', (size, at) => {
  expect(Math.fround(Math.fround(at) * Math.fround(timesTo(size, at)))).toBe(Math.fround(size));
});

// Catches: a browser that can't skip a room showed both at once.
it('without the browser’s help a room stays hidden as the app hid it', () => {
  vi.stubGlobal('CSS', { supports: () => false });
  const { desk, frame, home } = rooms();
  hide(home);
  goHome();
  expect([frame.style.display, desk.hasAttribute('data-rests'), desk.style.zoom]).toEqual(['none', false, '']);
});
