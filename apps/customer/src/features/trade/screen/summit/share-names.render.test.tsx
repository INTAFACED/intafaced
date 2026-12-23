// @vitest-environment happy-dom
import { act } from 'react';
import type { Window as HappyWindow } from 'happy-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mockState, render } from '../perps/testing/desk-render.test-util';
import type { VenueFill, VenueOrder } from '../../venue-api';
import { tellListed } from '../../venue/desk-name';
import FuturesScreen from '../futures';

const SHARE = 'xyz:TSLA-PERP';
const BASE = 'xyz:TSLA';
const AT = '2026-11-24T00:00:00Z';
/** What a person opens: a row's own buttons first, while its tab is the open one, then the tabs, layouts and menus. */
const PARTS = ['tr[data-symbol] button', '[role="tab"], .tab-main, .lit-segmented > button, summary', '[aria-haspopup]'];
const READ = ['aria-label', 'aria-description', 'title', 'placeholder', 'alt', 'label'];

beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 10, 24, 10) }));
afterEach(() => void vi.useRealTimers());

/** Every word a person can see or hear that still holds the venue's code, with where it stands. */
function coded(): string[] {
  const found = new Set<string>();
  const note = (el: Element | null, how: string, text: string | null | undefined) => {
    if (!text || !/xyz:/i.test(text)) return;
    const at = el?.closest('[data-testid]')?.getAttribute('data-testid') ?? '';
    found.add(`${at} | ${how} | ${text.replace(/\s+/g, ' ').trim().slice(0, 140)}`);
  };
  if (/xyz:/i.test(document.body.textContent ?? '')) {
    const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (words.nextNode()) note(words.currentNode.parentElement, 'text', words.currentNode.textContent);
  }
  for (const name of READ) for (const el of document.body.querySelectorAll(`[${name}*="xyz:"]`)) note(el, name, el.getAttribute(name));
  for (const el of document.body.querySelectorAll('input')) if (!/^(radio|checkbox|hidden)$/.test(el.type)) note(el, 'field', el.value);
  return [...found];
}

function onShare() {
  const like = mockState.markets[0]!;
  const share = { ...like, symbol: SHARE, baseAsset: BASE };
  mockState.markets = [share];
  tellListed(mockState.markets);
  const why = `${SHARE} was delisted on INTAFACED at ${AT}; only closing (reduce-only) orders are routed`;
  mockState.gated = [{ symbol: SHARE, open: false, code: 'test', message: why, blockers: [{ code: 'test', message: why }] }];
  mockState.positions = mockState.positions.map((one) => ({ ...one, symbol: SHARE }));
  mockState.orders = mockState.orders.map((one) => ({ ...one, symbol: SHARE }));
  const order = { ...mockState.orders[0]!, venueClientOrderId: '0x51', status: 'filled', filled: '0.1', remaining: '0' } as VenueOrder;
  mockState.recent = [{ order, placedAt: AT }];
  const fill = {
    fillId: 'f1',
    venueOrderId: '7',
    venueClientOrderId: '0xabc',
    symbol: SHARE,
    side: 'buy',
    role: 'taker',
    price: '59000',
    amount: '0.5',
  };
  mockState.fills = [{ ...fill, venueFee: '1', builderFee: '0', feeAsset: 'USDC', realisedPnl: '0', filledAt: AT } as VenueFill];
  mockState.best = { bid: '59999.9', ask: '60000.1' };
  const book = { symbol: SHARE, bids: [{ price: '59999.9', amount: '1' }], asks: [{ price: '60000.1', amount: '1' }] };
  const tape = [{ tradeId: 't1', symbol: SHARE, price: '60000', amount: '0.2', takerSide: 'buy', executedAt: AT }];
  mockState.read = (key) => {
    const value = key.startsWith('venue-book') ? book : key.startsWith('venue-tape') ? tape : null;
    return value && { data: { asOf: AT, value }, failure: null, reload: () => undefined };
  };
}

// Catches: a panel that prints the market's own code. The type of a name and of a code is the same string, and two sweeps by hand missed places (intafaced#16708).
it.each([1440, 390])('at %i px, no panel of the desk shows or speaks the code of a share, in any layout or tab', (width) => {
  const { happyDOM } = window as typeof window & Pick<HappyWindow, 'happyDOM'>;
  happyDOM.setViewport({ width, height: 900 });
  onShare();
  const search = `?symbol=${encodeURIComponent(SHARE)}`;
  history.replaceState(null, '', `/trade/futures${search}`);
  render(<FuturesScreen path="/trade/futures" search={search} params={{}} />);
  expect(document.body.textContent).toContain('TSLA-PERP');
  const found = new Set(coded());
  const opened = new Set<string>();
  const nameOf = (el: Element) =>
    `${el.closest('[data-testid]')?.getAttribute('data-testid')} ${el.getAttribute('aria-label') ?? el.textContent}`;
  for (;;) {
    const next = PARTS.flatMap((part) => [...document.querySelectorAll<HTMLElement>(part)]).find((el) => !opened.has(nameOf(el)));
    if (!next) break;
    opened.add(nameOf(next));
    act(() => next.click());
    for (const one of coded()) found.add(one);
  }
  expect(opened.size).toBeGreaterThan(20);
  expect([...found]).toEqual([]);
});
