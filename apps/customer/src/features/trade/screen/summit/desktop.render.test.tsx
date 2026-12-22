// @vitest-environment happy-dom
import { act } from 'react';
import type { Window as HappyWindow } from 'happy-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import { savePreferences } from '../../../../shared/preferences';
import { host, mockState, pick, press, render, root, setRoot, tabTo, typeInto } from '../perps/testing/desk-render.test-util';
import FuturesScreen from '../futures';
import type { VenueOrder } from '../../venue-api';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 10, 24, 10) });
});
afterEach(() => {
  vi.useRealTimers();
});

function viewport(width: number) {
  const { happyDOM } = window as typeof window & Pick<HappyWindow, 'happyDOM'>;
  happyDOM.setViewport({ width, height: 900 });
}
function open(search = '') {
  history.replaceState(null, '', '/trade/futures' + search);
  render(<FuturesScreen path="/trade/futures" search={search} params={{}} />);
}
const active = () => host.querySelector('.tab-main[aria-current="true"]')?.textContent;
const panel = (name: string) => host.querySelector('[data-testid="perps-' + name + '"]');
const menu = (name: string) => panel(name)?.querySelector('button[aria-label="Panel menu"]');
const reload = () => {
  const mounted = root!;
  setRoot(null);
  act(() => mounted.unmount());
  open();
};

// Catches: treating an existing Trade layout like a fresh Summit account. A schema round trip does not exercise the futures opener.
it('opens Summit on a fresh desktop and keeps a saved Trade workspace on return', () => {
  viewport(1440);
  open();
  expect(active()).toBe('Summit');
  for (const name of ['account', 'markets', 'chart', 'depth', 'blotter', 'ticket']) expect(panel(name), name).not.toBeNull();
  press(panel('layout-add'));
  press(panel('preset-trade'));
  expect(active()).toBe('Trade');
  expect(panel('orders')).not.toBeNull();
  reload();
  expect(active()).toBe('Trade');
  expect(panel('orders')).not.toBeNull();
  press(panel('layout-summit')?.querySelector('.tab-main'));
  expect(active()).toBe('Summit');
  expect(panel('depth')).not.toBeNull();
});

// Catches: the Summit starting layout displacing an explicit Trade link before any layouts have been saved.
it('opens a fresh desktop Trade link on Trade without marking the layout lost', () => {
  viewport(1440);
  open('?layout=trade');
  expect(active()).toBe('Trade');
  expect(panel('orders')).not.toBeNull();
  expect(panel('layout-lost')).toBeNull();
  expect(new URLSearchParams(location.search).get('layout')).toBe('trade');
});

// Catches: losing the Summit grid when the ticket is removed or moving a divider with a layout shortcut. Generic grid tests cannot see portal or key events.
it('keeps Summit and the ticket draft through removal and restore, and accepts only unmodified arrows for resizing', () => {
  viewport(1440);
  open();
  const size = () =>
    host.querySelector<HTMLInputElement>('input[data-testid="perps-ticket-size"], [data-testid="perps-ticket-size"] input')!;
  typeInto(size(), '0.25');
  expect(size().value).toBe('0.25');
  const layout = () => [...host.querySelectorAll<HTMLElement>('.sm-cell')].map((el) => el.style.gridArea);
  const original = layout();
  const row = host.querySelector<HTMLElement>('.sm-divider.rows[aria-valuenow="18"]')!;
  const arrow = (ctrlKey: boolean) =>
    act(() => row.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', ctrlKey, bubbles: true })));
  arrow(true);
  expect(layout()).toEqual(original);
  arrow(false);
  expect(layout()).not.toEqual(original);
  pick(menu('ticket'), 'perps-ticket-remove');
  expect(host.querySelector('.summit-room')).not.toBeNull();
  expect(panel('ticket')).toBeNull();
  press(menu('chart'));
  press([...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent === 'Reset layout'));
  expect(layout()).toEqual(original);
  expect(size().value).toBe('0.25');
});

// Catches: a compact desk losing Place again with its separate orders panel, revealing a masked size, or sending an order instead of opening review. Fixtures alone do not exercise the action.
it('keeps position privacy and replays a cancelled limit from Summit history into one review', async () => {
  viewport(1024);
  mockState.recent = [
    {
      order: {
        ...mockState.orders[0]!,
        symbol: 'ETH-PERP',
        venueClientOrderId: '0xc0ffee',
        side: 'sell',
        amount: '0.25',
        price: '3100.5',
        status: 'canceled',
      } as VenueOrder,
      placedAt: '2026-11-24T10:00:00Z',
    },
  ];
  open();
  expect(active()).toBe('Summit');
  act(() => savePreferences({ hideBalances: true }));
  for (const key of ['unrealised', 'size', 'entry', 'liquidation'])
    expect(panel('blotter')?.querySelector('[data-symbol="BTC-PERP"] [data-cell="' + key + '"]')?.textContent, key).toBe(HIDDEN_MASK);
  tabTo('History');
  tabTo('Orders');
  const again = host.querySelector<HTMLButtonElement>('tr[data-client-order-id="0xc0ffee"] td[data-cell="again"] button')!;
  expect(again?.getAttribute('aria-label')).toBe('Place again: Sell ETH-PERP');
  mockState.venueCalls.length = 0;
  await act(async () => again.click());
  expect(panel('ticket')?.querySelector<HTMLInputElement>('.pd-panel-search input')?.value).toBe('ETH-PERP');
  expect(host.querySelector<HTMLInputElement>('input[data-testid="perps-ticket-price"]')?.value).toBe('3100.5');
  expect(mockState.venueCalls).toEqual(['preview']);
});
