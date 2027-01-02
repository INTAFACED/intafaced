// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as shown from '../../frame/last';
import { asOld, inksOf, parts, reads, stands } from './last-home';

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
  // The day it was left: a picture from another year says its year too.
  vi.setSystemTime(AT + 3_600_000);
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this.closest('[hidden]') ? 0 : 100;
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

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
  ['a page that is shut behind a sheet', () => glass('', { beside: '<div data-shut></div>' }), false],
  ['old prices', () => glass('', { chip: '<span class="warn"><i></i>Prices from 14:01</span>' }), false],
  ['old prices on the phone', () => phone('<span class="feed warn"><i></i>Prices from 14:01</span>'), false],
  ['trades that are being read', () => glass('', { home: 'home ft-reading' }), false],
  ['a book that is only an example', () => glass('', { home: 'home" data-projecting="' }), false],
  ['a field that somebody types in', () => glass('You have $49,312.40 <input value="0x1f">'), false],
  ['a figure that waits', () => glass('You have <b>Reading…</b>'), false],
  ['dots in place of a figure', () => glass('You have <b>…</b>'), false],
  ['an amount that was cut', () => glass('You own <b>0.01234567…</b>'), true],
  ['one that waits unseen', () => glass('You have $49,312.40 <b hidden>Reading…</b>'), true],
])('is taken of %s: %s', (_, room, may) => {
  expect(stands(room())).toBe(may);
});

// Catches: a picture that goes by other rules than the one it was taken by, so it leaves while something is still being read or drawn, or late.
it('counts the small charts somebody sees, and what is still being read, as the picture does', () => {
  const home = glass(
    '<canvas width="9"></canvas><canvas></canvas><canvas class="pool" width="9"></canvas><i hidden><canvas width="9"></canvas></i><canvas width="9" class="below"></canvas>',
  );
  home.querySelector('.below')!.getBoundingClientRect = () => new DOMRect(0, innerHeight + 40, 90, 30);
  expect(inksOf(home)).toBe(1);
  expect([String(inksOf), String(reads)]).toEqual([String(shown.inksOf), String(shown.reads)]);
});

// Catches: old figures that pass for live ones, and in a picture of Home a name, an address, something opened or what lies in another room.
it('says how old it is, and has no name, address, window or other room in it', () => {
  const copy = glass(
    `You have $49,312.40<dialog>Sell 0.25 BTC</dialog><div role="tooltip">0.25</div><p>Waits for 0x1F9a…22c1</p><p>Code sent to ann@home.test</p>`,
    {
      beside: '<main hidden><div class="money">Sent to Ben: thanks for dinner</div></main>',
      chip: `${LIVE}<div class="me"><button>Ann Smith</button></div>`,
    },
  );
  asOld(copy, AT);
  expect(copy.querySelector('.live, dialog, [role=tooltip]')).toBeNull();
  expect(copy.querySelector('.who')!.textContent).toMatch(/^As of 27 Dec, \d\d:02/);
  expect(copy.textContent).toContain('49,312.40');
  expect(copy.textContent).not.toMatch(/0\.25|0x1f|22c1|ann|smith|ben|dinner/i);
  asOld(glass('', { chip: `${LIVE}<div class="me"><button>Your account</button></div>` }), AT);
  expect(document.querySelector('.me')!.textContent).toBe('Your account');
  // As much room as before, so nothing beside it moves.
  expect(copy.querySelector('.me')!.textContent).toHaveLength('Ann Smith'.length);

  const asks = glass(
    '<section class="needs warm"><p>1 item to review</p></section><section class="needs calm"><p>Nothing waits</p></section>',
  );
  asOld(asks, AT);
  expect([...asks.querySelectorAll<HTMLElement>('.needs p')].map((one) => one.style.visibility)).toEqual(['hidden', '']);

  const small = phone();
  small
    .querySelector('.page')!
    .append(Object.assign(document.createElement('div'), { className: 'moneyroom', innerHTML: 'Money $12,400' }));
  asOld(small, AT);
  expect(small.querySelector('.top')!.textContent).toMatch(/^As of 27 Dec, \d\d:02/);
  expect(small.textContent).not.toContain('12,400');
  expect(small.textContent).toContain('49,312.40');
});

// Catches: a card that is cut by the dock and so never found where it stood, a gap between two of them through which the page behind is seen, and one below
// the dock that nobody sees and that holds the others up.
it('notes each card of the phone that is seen, edge to edge from its head to the dock', () => {
  const room =
    put(`<div class="ph"><div class="home"><header class="top"></header><section>Hero</section><i hidden></i><section>Trades</section>
    <section>Below</section><div class="home-end"></div></div><nav class="dock"></nav></div>`);
  const [w, h] = [innerWidth, innerHeight];
  const places: [string, number, number][] = [
    ['.top', 0, 0.1],
    ['section:nth-of-type(1)', 0.12, 0.3],
    ['section:nth-of-type(2)', 0.44, 0.5],
    ['section:nth-of-type(3)', 0.96, 0.2],
    ['.dock', 0.8, 0.2],
  ];
  for (const [is, y, tall] of places) room.querySelector(is)!.getBoundingClientRect = () => new DOMRect(0, y * h, w, tall * h);
  const [home, ...none] = parts(room),
    round = (all: readonly number[]) => all.map((n) => Math.round(n * 100) / 100);
  expect([none.length, home!.is, home!.long]).toEqual([0, '.home', true]);
  expect(home!.cards!.map((one) => [one.is, round(one.at), round(one.stood)])).toEqual([
    ['.home > :nth-child(2)', [0, 0.1, 1, 0.32], [0, 0.12, 1, 0.3]],
    ['.home > :nth-child(4)', [0, 0.42, 1, 0.38], [0, 0.44, 1, 0.5]],
  ]);
});
