// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { asOld, stands } from './last-home';

const AT = Date.UTC(2026, 11, 27, 6, 2);
const LIVE = '<span class="live"><i></i>Live</span>';
const put = (html: string): HTMLElement => {
  document.body.innerHTML = `<div id="root">${html}</div>`;
  return document.querySelector('.glass, .ph')!;
};
const glass = (inside = 'You have $49,312.40', { room = 'glass', home = 'home', chip = LIVE, beside = '' } = {}): HTMLElement =>
  put(`<div class="${room}"><header class="bar"><button class="palette">Search…</button><div class="who">${chip}</div></header>
    <main><div class="${home}"><section class="hero">${inside}</section></div></main>${beside}</div>`);
const phone = (chip = LIVE.replace('live', 'feed live')): HTMLElement =>
  put(`<div class="ph"><div class="scene"><div class="room"><div class="page"><canvas class="pool"></canvas><div class="home">
    <header class="top">${chip}</header><section>You have $49,312.40</section></div></div></div></div></div>`);

beforeEach(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.closest('[hidden]') ? 0 : 100;
    },
  });
});
afterEach(() => void vi.restoreAllMocks());

// Catches: a picture of a review, of a page over Home or of a question that waits, of prices that weren't live, of an example book, and of figures that
// weren't there yet.
it.each<[string, () => HTMLElement, boolean]>([
  ['Home as it stands', () => glass(), true],
  ['Home on the phone', () => phone(), true],
  ['another room', () => glass('', { home: 'markets' }), false],
  ['Home behind another room', () => glass('', { home: 'home" hidden="' }), false],
  ['a page over it', () => glass('', { room: 'glass staged' }), false],
  ['an answer that is asked for', () => glass('', { room: 'glass asks' }), false],
  ['a review', () => glass('', { beside: '<dialog open>Sell 0.25 BTC</dialog>' }), false],
  ['a menu', () => glass('', { beside: '<div role="menu"></div>' }), false],
  ['a page that steps back', () => glass('', { beside: '<div inert></div>' }), false],
  ['old prices', () => glass('', { chip: '<span class="warn"><i></i>Prices from 14:01</span>' }), false],
  ['old prices on the phone', () => phone('<span class="feed warn"><i></i>Prices from 14:01</span>'), false],
  ['trades that are being read', () => glass('', { home: 'home ft-reading' }), false],
  ['a book that is only an example', () => glass('', { home: 'home" data-projecting="' }), false],
  ['a figure that waits', () => glass('You have <b>Reading…</b>'), false],
  ['one that waits unseen', () => glass('You have $49,312.40 <b hidden>Reading…</b>'), true],
])('is taken of %s: %s', (_, room, may) => {
  expect(stands(room())).toBe(may);
});

// Catches: old figures that pass for live ones, and something typed, opened or lying in another room in a picture of Home.
it('says how old it is, and has nothing typed and no other room in it', () => {
  const copy = glass(
    '<input value="0.25"><textarea>Bought too early</textarea><dialog>Sell 0.25 BTC</dialog><div role="tooltip">0.25</div>',
  );
  asOld(copy, AT);
  expect(copy.querySelector('.live, dialog, [role=tooltip]')).toBeNull();
  expect(copy.querySelector('.who')!.textContent).toMatch(/^As of 27 Dec, \d\d:02/);
  expect(copy.innerHTML).not.toMatch(/0\.25|too early/);

  const small = phone();
  small
    .querySelector('.page')!
    .append(Object.assign(document.createElement('div'), { className: 'moneyroom', innerHTML: 'Money $12,400' }));
  asOld(small, AT);
  expect(small.querySelector('.top')!.textContent).toMatch(/^As of 27 Dec, \d\d:02/);
  expect(small.textContent).not.toContain('12,400');
  expect(small.textContent).toContain('49,312.40');
});
