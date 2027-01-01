// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as shown from '../../frame/last';
import { asOld, nameOf, OPEN, pressesOf, stands, waits, wordsOf } from './last-picture';

const AT = Date.UTC(2026, 11, 27, 6, 2);
// The day it was left: a picture from another year says its year too.
beforeEach(() => void vi.setSystemTime(AT + 3_600_000));
afterEach(() => void vi.useRealTimers());
const desk = (inside = '', foot = 'foot') => {
  const one = document.createElement('div');
  one.className = 'summit';
  one.innerHTML = `<div class="workArea">
    <div class="box" data-box="ticket1"><section class="panel ticket"><div class="head"><b>Order</b></div>
      <form class="orderForm"><label>Price <input value="64012.5" placeholder="64,010"></label><span>Available <b>$12,400.22</b></span>
      <button>Buy 0.25 BTC</button></form></section></div>
    <div class="box" data-box="book1"><div class="ladder">64,010 1.2</div></div>
    ${inside}
    <footer class="${foot}"><span role="status"><i class="dot"></i><span class="sayAll">Live prices</span></span><span class="warn">BTC · sent at 14:01</span></footer>
  </div>`;
  document.body.replaceChildren(one);
  return one;
};

// Catches: a price or an amount in the ticket of a picture, where somebody could take it for the one they are about to order at.
it.each([
  ['as it came', 'ticket1'],
  ['in a box that was another one before', 'orders1'],
])('has no figure in the ticket (%s), nothing typed, and says how old it is', (_, name) => {
  const copy = desk('<dialog open>Review 0.25 BTC at 64,012.5</dialog><div class="notice">Bought at 64,000</div>');
  copy.querySelector('.ticket')!.closest('.box')!.setAttribute('data-box', name);
  asOld(copy, AT);
  const ticket = copy.querySelector('.ticket')!;
  expect(ticket.outerHTML.replace(/data-box="\w+"/, '')).not.toMatch(/\d/);
  expect(ticket.textContent).toContain('Available');
  expect(copy.querySelector('dialog, .notice, .foot .warn')).toBeNull();
  expect(copy.querySelector('.ladder')!.className).toContain('before');
  expect(copy.hasAttribute('data-asleep')).toBe(true);
  expect(copy.querySelector('.foot')!.textContent).toMatch(/As of 27 Dec, \d\d:02.* · opening the desk…/);
});

// Catches: a picture of a review or of a question that waits for a yes, of prices that weren't live, and of boxes that had nothing yet.
it.each([
  ['a whole desk', desk(), true],
  ['its closed menus', desk('<div popover role="dialog" class="boxMenu"></div><dialog></dialog>'), true],
  ['an open question', desk('<div role="alertdialog"></div>'), false],
  ['a review', desk('<dialog open></dialog>'), false],
  [
    'an order that is being written',
    desk('<div class="box" data-box="ticket2"><form class="orderForm" data-open="true"></form></div>'),
    false,
  ],
  ['a menu', desk('<div role="menu"></div>'), false],
  ['a stop that is being moved', desk('<div class="stopResult"></div>'), false],
  ['an answer that is still open', desk('<div class="after waitReady"></div>'), false],
  ['old prices', desk('', 'foot old'), false],
  ['a box that waits', desk('<div class="box" data-box="x"><div class="pending" role="status">Loading</div></div>'), false],
  ['a figure that waits', desk('<div class="box" data-box="x">Available <span class="muted">Reading…</span></div>'), false],
  ['a chart without candles', desk('<div class="box" data-box="chart1"><section class="chart"><canvas></canvas></section></div>'), false],
  [
    'one in a box that was a book before',
    desk('<div class="box" data-box="book2"><section class="chart"><canvas></canvas></section></div>'),
    false,
  ],
  [
    'a book in a box that was a chart before',
    desk('<div class="box" data-box="chart2"><section class="book">64,010</section></div>'),
    true,
  ],
])('is taken of %s: %s', (_, one, may) => {
  expect(stands(one)).toBe(may);
});

// Catches: a picture that goes by another rule than the one it was taken by, so it covers a question or leaves before the figures are there.
it('goes by the rules it was taken by', () => {
  expect([OPEN, String(waits), String(nameOf)]).toEqual([shown.OPEN, String(shown.waits), String(shown.nameOf)]);
});

// Catches: an old list that stays over the live one until rows have come that nobody sees.
it('counts what is written where somebody sees it', () => {
  const box = document.createElement('div');
  box.innerHTML = '<div class="scroll"><p data-y="0">BTC 49,312</p><p data-y="90">ETH 1,580</p><p data-y="400">EWY 128.04</p></div>';
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this === box ? new DOMRect(0, 0, 100, 100) : new DOMRect(0, Number(this.getAttribute('data-y')), 100, 20);
  });
  expect(wordsOf(box)).toBe('BTC 49,312ETH 1,580'.length);
  vi.restoreAllMocks();
});

// Catches: a button that sends, noted as one that only opens the row it stands in, and a press on a row that somebody had pushed out of sight.
it('notes what only opens something by its name, and every other button without one', () => {
  const room = document.createElement('div');
  room.innerHTML = `<section aria-label="Prices" data-y="0"><button data-goes="coin SOL" data-y="10">SOL</button></section>
    <section aria-label="Your trades" data-y="100"><div style="overflow:auto" data-y="100">
      <button data-goes="line one" data-y="60">pushed out</button>
      <div role="button" data-goes="line two" data-y="110"><button data-y="112">Close</button></div></div></section>
    <section class="needs warm" data-y="200"><button data-goes="next" data-y="210">Look</button></section>
    <label data-goes="search" data-y="300"><input data-y="301"></label>
    <button data-y="5000">Buy</button>`;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return new DOMRect(0, Number(this.getAttribute('data-y')), innerWidth, this.matches('button') ? 20 : 60);
  });
  document.body.replaceChildren(room);
  expect(pressesOf(room).map(([, y, , , name]) => [Math.round(y * innerHeight), name])).toEqual([
    [10, 'coin SOL Prices'],
    [110, 'line two Your trades'],
    [112, undefined],
    [210, undefined],
    [300, 'search '],
  ]);
  vi.restoreAllMocks();
});
