// @vitest-environment happy-dom
// The chart's market search: Enter opens the first result listed, a press opens the list again after Escape or a pick with
// the field still focused, and leaving the field puts the open market's name back.
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { ChartSearch } from './ChartSearch';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const market = (baseAsset: string) =>
  ({ symbol: `${baseAsset}-PERP`, baseAsset, kind: 'perpetual', mark: { known: false }, openInterest: { known: false } }) as VenueMarket;
const LISTING = ['BTC', 'ETH', 'xyz:TSLA', 'xyz:GOLD'].map(market);

function Head() {
  const [symbol, choose] = useState('BTC-PERP');
  const shown = LISTING.find((m) => m.symbol === symbol)!;
  return <ChartSearch head={{ market: shown, perps: LISTING, listing: LISTING, choose, restore: () => {}, layer: { current: null } }} />;
}

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<Head />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const field = () => host.querySelector('input')!;
const listOpen = () => !host.querySelector<HTMLElement>('[data-testid="perps-chart-search"]')!.hidden;
const selected = () => field().value.slice(field().selectionStart ?? 0, field().selectionEnd ?? 0);
const press = () =>
  act(() => {
    field().focus();
    field().click();
  });
const key = (name: string) => act(() => void field().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })));
const type = (text: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), text);
    field().dispatchEvent(new Event('input', { bubbles: true }));
  });

it.each([
  ['gold', 'xyz:GOLD-PERP'],
  ['tsla', 'xyz:TSLA-PERP'],
  ['eth', 'ETH-PERP'],
  ['ethereum', 'ETH-PERP'],
])('%s and Enter opens %s, the first result, which is marked', (typed, symbol) => {
  press();
  type(typed);
  expect(host.querySelector('[role="option"][aria-selected="true"] .search-sym')?.textContent).toBe(symbol);
  key('Enter');
  expect([field().value, listOpen()]).toEqual([symbol, false]);
});

it('a name no market has is marked, and Enter changes nothing', () => {
  press();
  type('zzz');
  key('Enter');
  expect([field().value, field().getAttribute('aria-invalid')]).toEqual(['zzz', 'true']);
  act(() => field().blur());
  expect([field().value, listOpen()]).toEqual(['BTC-PERP', false]);
});

it('after Escape a press on the still focused field opens the list again, the name selected', () => {
  press();
  type('gold');
  key('Escape');
  expect([field().value, listOpen(), document.activeElement === field()]).toEqual(['BTC-PERP', false, true]);
  field().setSelectionRange(3, 3);
  press();
  expect([selected(), listOpen()]).toEqual(['BTC-PERP', true]);
});
