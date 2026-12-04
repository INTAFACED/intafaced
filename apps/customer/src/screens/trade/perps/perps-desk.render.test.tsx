// @vitest-environment happy-dom
import {
  mockState,
  deskState,
  host,
  root,
  render,
  today,
  perps,
  labelOf,
  key,
  pick,
  blotter,
  tabTo,
  setRoot,
  rowOrder,
  ETH_SHORT,
} from './testing/desk-render.test-util';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import type { VenueOrder } from '../../../features/trade/venue-api';
import { savePreferences } from '../../../shared/preferences';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import PerpsScreen from './';
import { recordedBestPrices, recordedVenueAccount } from '../../../features/trade/venue/recorded-venue.testkit';

const candle = (hour: number, open: string, close: string) => ({
  openAt: `2026-12-01T0${hour}:00:00.000Z`,
  openPrice: open,
  highPrice: close,
  lowPrice: open,
  closePrice: close,
  baseVolume: '3',
});

describe('/trade/perps, the chart', () => {
  // J-charts-desk-15 #3 "The order shows as a line with its size": a resting limit order with no position held.
  it('draws a resting limit order as a line at its price with its size, with no position held (#12223)', () => {
    mockState.positions = [];
    mockState.candles = { 'BTC-PERP': [candle(1, '58000', '58500'), candle(2, '58500', '59000'), candle(3, '59000', '60030')] };
    mockState.orders = [
      mockState.orders[0]!,
      // Another market's order, and a filled one, draw nothing here.
      { ...mockState.orders[0]!, symbol: 'ETH-PERP', venueOrderId: '8', venueClientOrderId: '0xdef', price: '3000' } as VenueOrder,
      {
        ...mockState.orders[0]!,
        venueOrderId: '9',
        venueClientOrderId: '0x123',
        price: '54000',
        remaining: '0',
        status: 'filled',
      } as VenueOrder,
    ];
    render(perps());
    const lines = mockState.chartLines.at(-1);
    expect(lines).toEqual([{ price: '55000', side: 'buy', title: 'Buy 0.1' }]);
  });

  it("privacy mode leaves the account's lines off the chart, keeping the market's own high and low; all return when shown (#12734)", () => {
    mockState.candles = { 'BTC-PERP': [candle(1, '58000', '58500'), candle(2, '58500', '59000'), candle(3, '59000', '60030')] };
    deskState.value = { chart: { highLow: true } };
    const prices = () => mockState.chartLines.at(-1)!.map((line) => line.price);
    render(perps());
    const shown = prices();
    expect(shown).toEqual(expect.arrayContaining(['59000', '54000', '55000', '60030', '58000']));
    act(() => savePreferences({ hideBalances: true }));
    expect(prices()).toEqual(['60030', '58000']);
    act(() => savePreferences({ hideBalances: false }));
    expect(prices()).toEqual(shown);
  });

  it("draws the account's chart look: no limit line with limit orders off, a trigger order by its kind, and the high and low", () => {
    mockState.positions = [];
    mockState.candles = { 'BTC-PERP': [candle(1, '58000', '58500'), candle(2, '58500', '59000'), candle(3, '59000', '60030')] };
    const stop: VenueOrder = {
      ...mockState.orders[0]!,
      venueOrderId: '10',
      venueClientOrderId: '0x456',
      type: 'market',
      price: '0',
      trigger: { price: '61000', source: 'mark', role: 'stop', state: 'waiting', triggeredAt: null, failure: null },
    };
    mockState.orders = [mockState.orders[0]!, stop];
    deskState.value = { chart: { orderKinds: { limit: false }, highLow: true } };
    render(perps());
    const lines = mockState.chartLines.at(-1)!;
    expect(lines.map((line) => [line.price, line.title])).toEqual([
      ['61000', 'Stop market buy 0.1'],
      ['60030', 'High'],
      ['58000', 'Low'],
    ]);
    expect(lines.find((line) => line.price === '55000')).toBeUndefined();
    deskState.value = {};
  });
});

describe('/trade/perps, the positions, orders and history tabs under the chart', () => {
  it('privacy mode leaves no size, entry or order price readable in any list, in its text or its markup; all return when shown (#12734)', () => {
    mockState.positions = [
      { ...mockState.positions[0]!, size: '0.5137', entryPrice: '59123', liquidationPrice: { known: true, value: '54321' } },
    ];
    const order = { ...mockState.orders[0]!, price: '55321', amount: '0.1379', filled: '0.0246', remaining: '0.1133', locked: '761.5' };
    const stop: VenueOrder = {
      ...order,
      venueOrderId: '10',
      venueClientOrderId: '0x456',
      trigger: { price: '61234', source: 'mark', role: 'stop', state: 'waiting', triggeredAt: null, failure: null },
    };
    mockState.orders = [order, stop];
    mockState.recent = [{ order: { ...order, averagePrice: '55298' }, placedAt: '2026-11-24T10:00:00Z' }];
    mockState.fills = [
      {
        fillId: 'f-1',
        venueClientOrderId: '0xabc',
        symbol: 'BTC-PERP',
        side: 'buy',
        price: '55298',
        amount: '0.0246',
        role: 'taker',
        venueFee: '0.4081',
        builderFee: '0.1362',
        feeAsset: 'USDC',
        realisedPnl: '17.31',
        filledAt: '2026-11-24T10:00:00Z',
      },
    ];
    const lists = {
      Positions: ['0.5137', '59123', '54321'],
      'Open orders': ['55321', '0.1379', '0.0246', '761.5', '61234'],
      History: ['55321', '55298', '0.1379', '0.0246', '0.4081', '0.1362', '17.31'],
    };
    const readable = (tab: string, figures: readonly string[]) => {
      tabTo(tab);
      const markup = blotter().innerHTML.replace(/(\d),(?=\d{3})/g, '$1');
      return figures.filter((figure) => markup.includes(figure));
    };
    render(perps());
    for (const [tab, figures] of Object.entries(lists)) expect(readable(tab, figures)).toEqual(figures);
    act(() => savePreferences({ hideBalances: true }));
    for (const [tab, figures] of Object.entries(lists)) expect(readable(tab, figures)).toEqual([]);
    act(() => savePreferences({ hideBalances: false }));
    for (const [tab, figures] of Object.entries(lists)) expect(readable(tab, figures)).toEqual(figures);
  });

  it('sorts the positions by a header, money compared as decimals, with the arrow on the sorted header', () => {
    mockState.positions = [...mockState.positions, ETH_SHORT];
    render(perps());
    const positions = blotter().querySelector('[data-testid="venue-positions"]')!;
    expect(rowOrder(positions)).toEqual(['BTC-PERP', 'ETH-PERP']);
    const head = () => [...positions.querySelectorAll('th')].find((th) => th.textContent?.startsWith('Unrealised'))!;
    expect(head().getAttribute('aria-sort')).toBe('none');
    // A figure sorts largest first, then flips: -20 below 500, never compared as text ("-20" < "500" either way, so the
    // size column, "0.5" against "2", is checked too).
    act(() => head().querySelector('button')!.click());
    expect(head().getAttribute('aria-sort')).toBe('descending');
    expect(head().querySelector('.lt-arrow-down')).not.toBeNull();
    expect(rowOrder(positions)).toEqual(['BTC-PERP', 'ETH-PERP']);
    act(() => head().querySelector('button')!.click());
    expect(head().getAttribute('aria-sort')).toBe('ascending');
    expect(rowOrder(positions)).toEqual(['ETH-PERP', 'BTC-PERP']);
    const size = [...positions.querySelectorAll('th')].find((th) => th.textContent?.startsWith('Size'))!;
    act(() => size.querySelector('button')!.click());
    expect(rowOrder(positions)).toEqual(['ETH-PERP', 'BTC-PERP']);
    // The row's actions stay on the row it belongs to.
    expect(positions.querySelector('tr[data-symbol="ETH-PERP"] [aria-label*="ETH-PERP"]')).not.toBeNull();
  });

  it('draws each side in the market’s up or down colour, with its word', () => {
    mockState.positions = [...mockState.positions, ETH_SHORT];
    render(perps());
    const side = (symbol: string) => blotter().querySelector(`tr[data-symbol="${symbol}"] td[data-side]`)!;
    expect(side('BTC-PERP').getAttribute('data-side')).toBe('long');
    expect(side('ETH-PERP').getAttribute('data-side')).toBe('short');
    expect(side('BTC-PERP').textContent).not.toBe('');
    const css = readFileSync(join(process.cwd(), 'src/screens/trade/perps/blotter.css'), 'utf8');
    expect(css).toMatch(/td\[data-side='long'\],\s*\.pd-blotter td\[data-side='buy'\] \{\s*color: var\(--lit-up-text\);/);
    expect(css).toMatch(/td\[data-side='short'\],\s*\.pd-blotter td\[data-side='sell'\] \{\s*color: var\(--lit-down-text\);/);
  });

  it('sorts the orders and shows a cancelled order as an outlined chip', () => {
    mockState.orders = [
      ...mockState.orders,
      { ...mockState.orders[0]!, venueOrderId: '8', venueClientOrderId: '0xdef', price: '9000.5', status: 'canceled' } as VenueOrder,
    ];
    render(perps());
    tabTo('Open orders');
    const orders = blotter().querySelector('[data-testid="venue-open-orders"]')!;
    const ids = () => [...orders.querySelectorAll('tbody tr[data-client-order-id]')].map((r) => r.getAttribute('data-client-order-id'));
    expect(ids()).toEqual(['0xabc', '0xdef']);
    const price = [...orders.querySelectorAll('th')].find((th) => th.textContent?.startsWith('Price'))!;
    act(() => price.querySelector('button')!.click());
    act(() => price.querySelector('button')!.click());
    // Ascending: 9000.5 before 55000 (as decimals; as text "55000" would come first).
    expect(ids()).toEqual(['0xdef', '0xabc']);
    const chip = orders.querySelector('tr[data-client-order-id="0xdef"] td[data-cell="status"][data-status="canceled"] > bdi');
    expect(chip?.textContent).not.toBe('');
    expect(orders.querySelector('tr[data-client-order-id="0xabc"] td[data-status="open"]')).not.toBeNull();
    const css = readFileSync(join(process.cwd(), 'src/screens/trade/perps/blotter.css'), 'utf8');
    expect(css).toMatch(
      /\.pd-blotter td\[data-status='canceled'\] > bdi \{[^}]*border-radius: 0\.7143rem;[^}]*color: var\(--lit-down-text\);/,
    );
  });

  it('lists a cancelled limit order in History’s recent orders, as a Cancelled chip (#12197)', () => {
    const cancelled = {
      ...mockState.orders[0]!,
      symbol: 'ETH-PERP',
      venueOrderId: '9',
      venueClientOrderId: '0xc0ffee',
      type: 'limit',
      status: 'canceled',
    } as VenueOrder;
    mockState.orders = [];
    mockState.recent = [{ order: cancelled, placedAt: '2026-11-24T10:00:00Z' }];
    render(perps());
    tabTo('History');
    const recent = blotter().querySelector('[data-testid="venue-recent-orders"]')!;
    expect(recent).not.toBeNull();
    const row = recent.querySelector('tr[data-client-order-id="0xc0ffee"]')!;
    expect(row).not.toBeNull();
    expect(row.textContent).toContain('ETH-PERP');
    const chip = row.querySelector('td[data-cell="status"][data-status="canceled"] > bdi');
    expect(chip?.textContent).toBe('Cancelled');
    // History is a record: a finished order there has no Cancel key.
    expect([...row.querySelectorAll('button')].map((b) => b.textContent)).not.toContain('Cancel again');
  });

  it('separates Avg fill price from Limit in History’s recent orders, never showing a market order’s slippage bound as its fill price (#12594)', () => {
    const base = {
      ...mockState.orders[0]!,
      symbol: 'XEXB-PERP',
      amount: '0.2',
    } as VenueOrder;
    mockState.orders = [];
    mockState.recent = [
      {
        order: {
          ...base,
          venueOrderId: '101',
          venueClientOrderId: '0x00000000000000000000000000000101',
          side: 'buy',
          type: 'market',
          timeInForce: 'IOC',
          price: '100.6',
          filled: '0.2',
          remaining: '0',
          averagePrice: '100.1',
          status: 'filled',
        },
        placedAt: '2026-12-03T07:03:00Z',
      },
      {
        order: {
          ...base,
          venueOrderId: '102',
          venueClientOrderId: '0x00000000000000000000000000000102',
          side: 'sell',
          type: 'market',
          timeInForce: 'IOC',
          price: '90',
          filled: '0.2',
          remaining: '0',
          averagePrice: '99.9',
          status: 'filled',
          reduceOnly: true,
        },
        placedAt: '2026-12-03T07:03:09Z',
      },
      {
        order: {
          ...base,
          venueOrderId: '103',
          venueClientOrderId: '0x00000000000000000000000000000103',
          side: 'buy',
          type: 'limit',
          timeInForce: 'GTC',
          price: '100.5',
          filled: '0.2',
          remaining: '0',
          averagePrice: '100.1',
          status: 'filled',
        },
        placedAt: '2026-12-03T07:02:00Z',
      },
      {
        order: {
          ...base,
          venueOrderId: '104',
          venueClientOrderId: '0x00000000000000000000000000000104',
          side: 'sell',
          type: 'limit',
          timeInForce: 'GTC',
          price: '86.4',
          filled: '0',
          remaining: '0',
          averagePrice: null,
          status: 'canceled',
        },
        placedAt: '2026-12-03T07:01:00Z',
      },
      {
        // A venue whose orderHistory leaves averagePrice null: exact fills for the whole filled size give the average.
        order: {
          ...base,
          venueOrderId: '105',
          venueClientOrderId: '0x00000000000000000000000000000105',
          side: 'buy',
          type: 'market',
          timeInForce: 'IOC',
          price: '100.6',
          filled: '0.2',
          remaining: '0',
          averagePrice: null,
          status: 'filled',
        },
        placedAt: '2026-12-03T07:00:30Z',
      },
      {
        // When fills do not cover the whole filled size, Avg fill price stays — rather than guessing or falling back to the bound.
        order: {
          ...base,
          venueOrderId: '106',
          venueClientOrderId: '0x00000000000000000000000000000106',
          side: 'buy',
          type: 'market',
          timeInForce: 'IOC',
          price: '100.6',
          filled: '0.2',
          remaining: '0',
          averagePrice: null,
          status: 'filled',
        },
        placedAt: '2026-12-03T07:00:00Z',
      },
    ];
    mockState.fills = [
      {
        fillId: 'f-105-a',
        venueClientOrderId: '0x00000000000000000000000000000105',
        symbol: 'XEXB-PERP',
        side: 'buy',
        price: '100.1',
        amount: '0.1',
        role: 'taker',
        venueFee: '0.005',
        builderFee: '0',
        feeAsset: 'USDC',
        realisedPnl: null,
        filledAt: '2026-12-03T07:00:30Z',
      },
      {
        fillId: 'f-105-b',
        venueClientOrderId: '0x00000000000000000000000000000105',
        symbol: 'XEXB-PERP',
        side: 'buy',
        price: '100.3',
        amount: '0.1',
        role: 'taker',
        venueFee: '0.005',
        builderFee: '0',
        feeAsset: 'USDC',
        realisedPnl: null,
        filledAt: '2026-12-03T07:00:31Z',
      },
      {
        fillId: 'f-106-partial',
        venueClientOrderId: '0x00000000000000000000000000000106',
        symbol: 'XEXB-PERP',
        side: 'buy',
        price: '100.1',
        amount: '0.1',
        role: 'taker',
        venueFee: '0.005',
        builderFee: '0',
        feeAsset: 'USDC',
        realisedPnl: null,
        filledAt: '2026-12-03T07:00:00Z',
      },
    ];
    render(perps());
    tabTo('History');
    const recent = blotter().querySelector('[data-testid="venue-recent-orders"]')!;
    expect(recent).not.toBeNull();
    const headers = [...recent.querySelectorAll('thead th')].map((th) => th.textContent?.trim());
    expect(headers).toContain('Avg fill price');
    expect(headers).toContain('Limit');
    expect(headers).not.toContain('Price');

    const cellsOf = (id: string) => {
      const row = recent.querySelector(`tr[data-client-order-id="${id}"]`)!;
      expect(row, id).not.toBeNull();
      return {
        row,
        avg: row.querySelector('td[data-cell="avg-fill-price"]')?.textContent?.trim(),
        limit: row.querySelector('td[data-cell="limit"]')?.textContent?.trim(),
      };
    };

    const marketBuy = cellsOf('0x00000000000000000000000000000101');
    expect(marketBuy.avg).toBe('100.1');
    expect(marketBuy.limit).toBe('—');
    expect(marketBuy.row.textContent).not.toContain('100.6');

    const marketSell = cellsOf('0x00000000000000000000000000000102');
    expect(marketSell.avg).toBe('99.9');
    expect(marketSell.limit).toBe('—');
    expect(marketSell.row.textContent).not.toContain('90');

    const filledLimit = cellsOf('0x00000000000000000000000000000103');
    expect(filledLimit.avg).toBe('100.1');
    expect(filledLimit.limit).toBe('100.5');

    const cancelledLimit = cellsOf('0x00000000000000000000000000000104');
    expect(cancelledLimit.avg).toBe('—');
    expect(cancelledLimit.limit).toBe('86.4');

    const fromFills = cellsOf('0x00000000000000000000000000000105');
    expect(fromFills.avg).toBe('100.2');
    expect(fromFills.limit).toBe('—');

    const partialFills = cellsOf('0x00000000000000000000000000000106');
    expect(partialFills.avg).toBe('—');
    expect(partialFills.limit).toBe('—');
    expect(partialFills.row.textContent).not.toContain('100.6');
  });

  it('sorts History’s recent orders by Status and by decimal figures, with the arrow on the sorted header (#12598)', () => {
    const base = mockState.orders[0]!;
    mockState.orders = [];
    mockState.recent = [
      {
        order: {
          ...base,
          venueOrderId: '12',
          venueClientOrderId: '0xf222',
          type: 'market',
          price: '9000.5',
          filled: '0.1',
          averagePrice: '9000.5',
          status: 'filled',
        } as VenueOrder,
        placedAt: '2026-11-24T10:02:00Z',
      },
      {
        order: {
          ...base,
          venueOrderId: '11',
          venueClientOrderId: '0xc0ffee',
          type: 'limit',
          price: '55000',
          filled: '0',
          averagePrice: null,
          status: 'canceled',
        } as VenueOrder,
        placedAt: '2026-11-24T10:01:00Z',
      },
      {
        order: {
          ...base,
          venueOrderId: '10',
          venueClientOrderId: '0xf111',
          type: 'market',
          price: '60000',
          filled: '0.1',
          averagePrice: '60000',
          status: 'filled',
        } as VenueOrder,
        placedAt: '2026-11-24T10:00:00Z',
      },
    ];
    render(perps());
    tabTo('History');
    const recent = blotter().querySelector('[data-testid="venue-recent-orders"]')!;
    const ids = () => [...recent.querySelectorAll('tbody tr[data-client-order-id]')].map((r) => r.getAttribute('data-client-order-id'));
    const head = (name: string) => [...recent.querySelectorAll('th')].find((th) => th.textContent?.startsWith(name))!;

    expect(ids()).toEqual(['0xf222', '0xc0ffee', '0xf111']);
    expect(head('Status').getAttribute('aria-sort')).toBe('none');
    const statusButton = head('Status').querySelector<HTMLButtonElement>('button.lt-sort');
    expect(statusButton).not.toBeNull();

    // Text sort starts ascending: Cancelled grouped before Filled.
    act(() => statusButton!.click());
    expect(head('Status').getAttribute('aria-sort')).toBe('ascending');
    expect(head('Status').querySelector('.lt-arrow-up')).not.toBeNull();
    expect(ids()).toEqual(['0xc0ffee', '0xf222', '0xf111']);

    // Second click flips to descending: Filled grouped before Cancelled.
    act(() => head('Status').querySelector<HTMLButtonElement>('button.lt-sort')!.click());
    expect(head('Status').getAttribute('aria-sort')).toBe('descending');
    expect(head('Status').querySelector('.lt-arrow-down')).not.toBeNull();
    expect(ids()).toEqual(['0xf222', '0xf111', '0xc0ffee']);

    // Avg fill price compares as a decimal, never text ("9000.5" below "60000"), with unknown (cancelled) last both ways.
    act(() => head('Avg fill price').querySelector<HTMLButtonElement>('button.lt-sort')!.click());
    expect(head('Avg fill price').getAttribute('aria-sort')).toBe('descending');
    expect(ids()).toEqual(['0xf111', '0xf222', '0xc0ffee']);
    act(() => head('Avg fill price').querySelector<HTMLButtonElement>('button.lt-sort')!.click());
    expect(head('Avg fill price').getAttribute('aria-sort')).toBe('ascending');
    expect(ids()).toEqual(['0xf222', '0xf111', '0xc0ffee']);

    // Limit puts the limit order ahead of market orders (whose Limit is —).
    act(() => head('Limit').querySelector<HTMLButtonElement>('button.lt-sort')!.click());
    expect(head('Limit').getAttribute('aria-sort')).toBe('descending');
    expect(ids()[0]).toBe('0xc0ffee');
  });

  it('shows an empty tab as one icon, one sentence and one small key that takes the person to the ticket', () => {
    mockState.positions = [];
    mockState.orders = [];
    render(perps());
    const empties: Array<[string, string, string]> = [
      ['Positions', 'positions', 'No open position on the venue.'],
      ['Open orders', 'orders', 'No open orders on the venue.'],
      ['History', 'history', 'No fills on the venue.'],
    ];
    for (const [tab, kind, sentence] of empties) {
      tabTo(tab);
      const empty = blotter().querySelector(`[data-testid="perps-empty-${kind}"]`)!;
      expect(empty, kind).not.toBeNull();
      expect(empty.querySelectorAll('svg')).toHaveLength(1);
      expect(empty.querySelector('p')?.textContent).toBe(sentence);
      const key = empty.querySelectorAll('button');
      expect(key).toHaveLength(1);
      expect(key[0]!.textContent).toBe('Trade BTC');
      (document.activeElement as HTMLElement | null)?.blur();
      act(() => key[0]!.click());
      expect(document.activeElement?.closest('[data-testid="perps-ticket"]'), kind).not.toBeNull();
    }
  });

  it('keeps the risk totals and the 0.65 s flatten hold on every layout', () => {
    render(perps());
    for (const code of ['Digit1', 'Digit2', 'Digit3', 'Digit4']) {
      key({ key: '¡', code, altKey: true });
      expect(host.querySelectorAll('[data-testid="perps-totals"] [data-testid="venue-flatten"]'), code).toHaveLength(1);
      expect(host.querySelectorAll('[data-testid="perps-totals"] [data-testid="venue-risk-strip"]'), code).toHaveLength(1);
    }
  });

  it('leaves today’s /trade/futures desk as it is: no sort keys, no desk empty state', () => {
    mockState.positions = [];
    render(today());
    const today_ = host.querySelector('[data-testid="venue-blotter"]')!;
    expect(today_.classList.contains('pd-blotter')).toBe(false);
    expect(today_.querySelector('[data-testid^="perps-empty"]')).toBeNull();
    expect(today_.querySelector('[data-testid="venue-positions"] .lt-quiet')?.textContent).toBe('No open position on the venue.');
    act(() => root!.unmount());
    mockState.positions = [ETH_SHORT];
    setRoot(createRoot(host));
    act(() => root!.render(today()));
    expect(host.querySelector('[data-testid="venue-positions"] .lt-sort')).toBeNull();
  });
});

// The parts of the redesign's order ticket (S13) that need markup, on this desk only.
describe('/trade/perps, the ticket’s steppers, bid and ask, estimate block and Clear key', () => {
  const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;

  const button = (name: string) =>
    [...ticket().querySelectorAll<HTMLButtonElement>('button')].find((b) => labelOf(b) === name || b.textContent === name);

  const box = (testId: string) => ticket().querySelector<HTMLInputElement>(`[data-testid="${testId}"]`)!;

  const press = (name: string) => act(() => button(name)!.click());

  const types = () => ticket().querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;

  const chooseType = (name: 'Limit' | 'Market') => {
    act(() => types().querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
    act(() => [...types().querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === name)!.click());
  };

  const type = (el: HTMLInputElement, value: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });

  const NEW_PARTS = ['perps-ticket-size', 'perps-ticket-price', 'perps-ticket-estimate', 'perps-ticket-clear'];

  const NEW_KEYS = ['Increase size', 'Decrease size', 'Increase price', 'Decrease price', 'Clear'];

  it('draws a stepper on Size and on the price, the bid and ask, the estimate and Clear; today’s futures ticket draws none', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    render(perps());
    for (const id of NEW_PARTS) expect(ticket().querySelector(`[data-testid="${id}"]`), id).not.toBeNull();
    for (const name of NEW_KEYS) expect(button(name), name).toBeDefined();
    act(() => root!.unmount());
    render(today());
    for (const id of NEW_PARTS) expect(ticket().querySelector(`[data-testid="${id}"]`), id).toBeNull();
    for (const name of NEW_KEYS) expect(button(name), name).toBeUndefined();
    expect(ticket().textContent).not.toContain('Bid 59,999.9');
    expect(ticket().textContent).not.toContain('Estimated cost');
  });

  it('steps Size by the lot size and the price by the tick size, digit for digit', () => {
    render(perps());
    chooseType('Limit');
    press('Increase size');
    expect(box('perps-ticket-size').value).toBe('0.01');
    press('Increase size');
    press('Increase size');
    press('Decrease size');
    expect(box('perps-ticket-size').value).toBe('0.02');
    type(box('perps-ticket-price'), '60000.9');
    press('Increase price');
    expect(box('perps-ticket-price').value).toBe('60001.0');
    press('Decrease price');
    press('Decrease price');
    expect(box('perps-ticket-price').value).toBe('60000.8');
  });

  it('shows the best bid and ask under the price’s words, and says when the venue has not answered', () => {
    render(perps());
    chooseType('Limit');
    expect(box('perps-ticket-price').closest('.lt-field')!.querySelector('small')!.textContent).toBe(
      'Bid and ask: the venue has not answered',
    );
    act(() => root!.unmount());
    mockState.best = { bid: '59999.9', ask: null };
    render(perps());
    chooseType('Limit');
    expect(box('perps-ticket-price').closest('.lt-field')!.querySelector('small')!.textContent).toBe('Bid 59,999.9 · Ask none');
  });

  it('the estimate block: the cost is the margin plus the opening fee, with the margin available under it, masked in privacy mode', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    mockState.balances = [{ asset: 'USDC-PERP', free: '3000', locked: '0', total: '3000' }];
    render(perps());
    chooseType('Limit');
    const cost = () => ticket().querySelector('[data-testid="perps-ticket-cost"]')!;
    const available = () => ticket().querySelector('[data-testid="perps-ticket-available"]')!;
    expect(available().textContent).toBe('Margin available 3,000 USDC');
    type(box('perps-ticket-size'), '0.1');
    type(box('perps-ticket-price'), '60000');
    // 0.1 at 60,000 is 6,000; at the position's 10x that is 600 of margin; a resting buy pays the maker 1 bp, 0.6.
    expect(cost().getAttribute('data-value')).toBe('600.6');
    expect(cost().textContent).toBe('600.60 USDC');
    const marginRow = () =>
      [...ticket().querySelectorAll('[data-testid="venue-ticket-summary"] .lt-kv-row, [data-testid="venue-ticket-summary"] div')].find(
        (row) => row.textContent?.startsWith('Margin at 10x'),
      );
    expect(marginRow()?.textContent).toBe('Margin at 10x600 USDC');
    act(() => savePreferences({ hideBalances: true }));
    expect(available().textContent).toBe(`Margin available ${HIDDEN_MASK}`);
    // Privacy mode masks the margin, and the cost made from it, are masked too; the order value is not a balance and stays.
    expect(marginRow()?.textContent).toBe(`Margin at 10x${HIDDEN_MASK}`);
    expect(cost().textContent).toBe(HIDDEN_MASK);
    expect(ticket().querySelector('[data-testid="venue-ticket-summary"]')?.textContent).toContain('6,000 USDC');
    act(() => root!.unmount());
    // No leverage known on this market yet: the cost waits for the review, never guessed.
    mockState.positions = [];
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-size'), '0.1');
    type(box('perps-ticket-price'), '60000');
    expect(cost().getAttribute('data-value')).toBeNull();
    expect(cost().textContent).toBe('At review');
  });

  it('chooses the order type from one Order type list: the venue’s types, and the resting ones it does not offer listed and refused (#12898)', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    render(perps());
    expect(types().querySelectorAll('button[aria-pressed]')).toHaveLength(0);
    const list = types().querySelector<HTMLButtonElement>('[role="combobox"]')!;
    expect(list.getAttribute('aria-label')).toBe('Order type');
    act(() => list.click());
    const options = [...types().querySelectorAll<HTMLElement>('[role="option"]')];
    expect(options.map((o) => [o.textContent, o.getAttribute('aria-disabled')])).toEqual([
      ['Limit', null],
      ['Market', null],
      ['Stop: not offered by this venue', 'true'],
      ['Take profit: not offered by this venue', 'true'],
      ['Trailing stop: not offered by this venue', 'true'],
    ]);
    act(() => options[2]!.click());
    expect(types().dataset.value).toBe('limit');
    act(() => list.click());
    chooseType('Market');
    expect(types().dataset.value).toBe('market');
  });

  it('opens on Limit with the best price it meets filled: the ask to buy, the bid to sell; the size stays blank; a typed price stays (#12898)', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    render(perps());
    expect(types().dataset.value).toBe('limit');
    expect(types().querySelector('[role="combobox"]')!.textContent).toBe('Limit');
    expect(box('perps-ticket-price').value).toBe('60000.1');
    expect(box('perps-ticket-size').value).toBe('');
    press('Short');
    expect(box('perps-ticket-price').value).toBe('59999.9');
    type(box('perps-ticket-price'), '59000');
    press('Long');
    expect(box('perps-ticket-price').value).toBe('59000');
    act(() => root!.unmount());
    // No best price read yet: the price waits blank, never guessed.
    mockState.best = null;
    render(perps());
    expect(box('perps-ticket-price').value).toBe('');
  });

  it('an order that costs more margin than is free warns under its size and turns Review off; a reduce or an unread balance is never held (#12898)', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    // The spot USDC beside it pays no perp margin: only the market's own balance counts.
    mockState.balances = [
      { asset: 'USDC', free: '0', locked: '0', total: '0' },
      { asset: 'USDC-PERP', free: '600.6', locked: '0', total: '600.6' },
    ];
    render(perps());
    chooseType('Limit');
    const short = () => ticket().querySelector('[data-testid="venue-margin-short"]');
    const review = () => button('Review long')!;
    type(box('perps-ticket-price'), '60000');
    // Just affordable: 0.1 at 60,000 at 10x is 600 of margin, plus the maker's 0.6, exactly the 600.6 free.
    type(box('perps-ticket-size'), '0.1');
    expect(short()).toBeNull();
    expect(review().disabled).toBe(false);
    // Too big: 0.11 costs 660.66, 60.06 more than is free.
    type(box('perps-ticket-size'), '0.11');
    expect(short()?.getAttribute('data-short')).toBe('60.06');
    expect(short()?.textContent).toBe('Not enough margin for this order: it needs 60.06 USDC more. Add money');
    expect(short()?.querySelector('a')?.getAttribute('href')).toBe('/trade/account');
    expect(review().disabled).toBe(true);
    // Reduce-only needs no new margin.
    act(() => (ticket().querySelector('[role="checkbox"], input[type="checkbox"]') as HTMLElement).click());
    expect(short()).toBeNull();
    expect(review().disabled).toBe(false);
    act(() => root!.unmount());
    // A short against the held 0.5 long only reduces it: no new margin.
    render(perps());
    chooseType('Limit');
    press('Short');
    type(box('perps-ticket-price'), '60000');
    type(box('perps-ticket-size'), '0.5');
    expect(short()).toBeNull();
    expect(button('Review short')!.disabled).toBe(false);
    act(() => root!.unmount());
    // A balance the venue has not answered is not a zero one: nothing is held.
    mockState.balances = null;
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-price'), '60000');
    type(box('perps-ticket-size'), '0.11');
    expect(short()).toBeNull();
    expect(review().disabled).toBe(false);
    act(() => root!.unmount());
    // Nor is a market's balance the answer leaves out: it reads as not read, never as zero.
    mockState.balances = [{ asset: 'USDC', free: '5000', locked: '0', total: '5000' }];
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-price'), '60000');
    type(box('perps-ticket-size'), '0.11');
    expect(short()).toBeNull();
    expect(ticket().querySelector('[data-testid="perps-ticket-available"]')?.getAttribute('data-value')).toBeNull();
    expect(review().disabled).toBe(false);
  });

  // The first order on a market, with no position yet, takes the leverage the person signed on the desk.
  it('with no position, the leverage set on the market gives the margin and the estimated cost before the review', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    mockState.balances = [{ asset: 'USDC-PERP', free: '3000', locked: '0', total: '3000' }];
    mockState.positions = [];
    mockState.leverage = { symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'isolated' };
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-size'), '0.01');
    type(box('perps-ticket-price'), '59000');
    const cost = ticket().querySelector('[data-testid="perps-ticket-cost"]')!;
    // 0.01 at 59,000 is 590; at the 5x set that is 118 of margin; a resting buy pays the maker 1 bp, 0.059.
    expect(cost.getAttribute('data-value')).toBe('118.059');
    expect(cost.textContent).toBe('118.06 USDC');
    const summary = ticket().querySelector('[data-testid="venue-ticket-summary"]')!.textContent;
    expect(summary).toContain('Margin at 5x118 USDC');
    expect(ticket().querySelector('[data-testid="perps-ticket-available"]')?.textContent).toBe('Margin available 3,000 USDC');
  });

  // The venue's own answers, played through the real adapter: J-derivatives-03's funded account after its fifth action,
  // holding an ETH long and its two exits, with spot USDC beside the perp account.
  it('on the venue’s recorded answers, a funded account reads the perp account’s free margin, not spot USDC, and Review is on (#12936)', async () => {
    const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
    mockState.markets = venue.markets.filter((m) => ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'].includes(m.symbol));
    mockState.balances = venue.balances;
    mockState.positions = venue.positions;
    mockState.orders = venue.orders;
    mockState.owner = venue.owner;
    const eth = mockState.markets.find((m) => m.symbol === 'ETH-PERP')!;
    // As the venue reported them: 50 spot USDC, and the perp account's 47.50753 free beside the long's margin.
    expect(eth.marginBalance).toBe('USDC-PERP');
    expect(venue.balances.map((b) => [b.asset, b.free])).toEqual([
      ['USDC', '50'],
      ['USDC-PERP', '47.50753'],
    ]);
    render(<PerpsScreen path="/trade/perps" search="?symbol=ETH-PERP" params={{}} />);
    chooseType('Limit');
    const available = ticket().querySelector('[data-testid="perps-ticket-available"]')!;
    expect(available.getAttribute('data-value')).toBe('47.50753');
    expect(available.textContent).toBe('Margin available 47.50753 USDC');
    type(box('perps-ticket-price'), '1600');
    type(box('perps-ticket-size'), '0.1');
    expect(ticket().querySelector('[data-testid="venue-margin-short"]')).toBeNull();
    expect(button('Review long')!.disabled).toBe(false);
  });

  // The venue lists its markets with no account, so a tier venue's listing names no rate; the ticket's cost and its
  // margin warning take the account's own rates, from the venue's recorded `userFees` answer for its address.
  it('on the venue’s recorded answers, the ticket shows the estimated cost at the account’s own rates, and an order past the free margin warns and turns Review off (#13008)', async () => {
    const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
    mockState.markets = venue.markets.filter((m) => ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'].includes(m.symbol));
    mockState.balances = venue.balances;
    mockState.positions = venue.positions;
    mockState.orders = venue.orders;
    mockState.owner = venue.owner;
    // The book's top as the venue answered it at that moment: a buy at 1,600 under the ask rests, so it pays the maker rate.
    mockState.best = await recordedBestPrices('J-derivatives-03-hl-venue', 'ETH-PERP', { afterWrites: 5 });
    expect(Number(mockState.best.ask)).toBeGreaterThan(1600);
    const eth = mockState.markets.find((m) => m.symbol === 'ETH-PERP')!;
    // The listing alone names no rate: the fault the issue showed.
    expect([eth.makerFeeBps, eth.takerFeeBps]).toEqual([{ known: false }, { known: false }]);
    const cost = () => ticket().querySelector('[data-testid="perps-ticket-cost"]')!;
    const short = () => ticket().querySelector('[data-testid="venue-margin-short"]');
    const enter = (size: string) => {
      chooseType('Limit');
      type(box('perps-ticket-price'), '1600');
      type(box('perps-ticket-size'), size);
    };
    // Before the account's rates are read, the cost waits for the review and nothing is held.
    render(<PerpsScreen path="/trade/perps" search="?symbol=ETH-PERP" params={{}} />);
    enter('0.1');
    expect(cost().getAttribute('data-value')).toBeNull();
    expect(cost().textContent).toBe('At review');
    act(() => root!.unmount());
    // With the account's own rates (1.5 bps as maker, 4.5 as taker), the cost is known.
    mockState.perpetualRates = venue.perpetualRates;
    expect(venue.perpetualRates).toEqual({ makerFeeBps: { known: true, value: '1.5' }, takerFeeBps: { known: true, value: '4.5' } });
    render(<PerpsScreen path="/trade/perps" search="?symbol=ETH-PERP" params={{}} />);
    enter('0.1');
    // The held ETH long is at 5x: 0.1 at 1,600 is 160, so 32 of margin, plus a resting buy's maker fee at 1.5 bps, 0.024.
    expect(venue.positions.find((p) => p.symbol === 'ETH-PERP')?.leverageBps).toBe(50_000);
    expect(cost().getAttribute('data-value')).toBe('32.024');
    expect(cost().textContent).toBe('32.03 USDC');
    expect(short()).toBeNull();
    expect(button('Review long')!.disabled).toBe(false);
    // 10 at 1,600 costs 3,200 of margin plus 2.4 of fee, 3,202.4: 3,154.89247 more than the 47.50753 free.
    type(box('perps-ticket-size'), '10');
    expect(cost().getAttribute('data-value')).toBe('3202.4');
    expect(short()?.getAttribute('data-short')).toBe('3154.89247');
    expect(short()?.textContent).toBe('Not enough margin for this order: it needs 3,154.90 USDC more. Add money');
    expect(button('Review long')!.disabled).toBe(true);
    // A margin asset other than the settle asset is never weighed against the cost, which is in the settle asset: Review
    // stays on and refuses it, naming both assets, and nothing is sent.
    press('More order options');
    const asset = [...ticket().querySelectorAll<HTMLSelectElement>('select')].find((el) => labelOf(el) === 'Margin asset')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(asset, 'USDC-PERP');
      asset.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(asset.value).toBe('USDC-PERP');
    expect(short()).toBeNull();
    expect(button('Review long')!.disabled).toBe(false);
    await act(async () => button('Review long')!.click());
    expect(ticket().querySelector('[role="alert"]')?.textContent).toBe(
      'Margin on ETH-PERP is posted in USDC; USDC-PERP cannot be used as its margin. Nothing was sent.',
    );
    expect(ticket().querySelector('[role="dialog"]')).toBeNull();
  });

  it('a size or price off the lot or tick step typed in a stepper box is still refused at Review, naming the step; nothing is asked of the venue', async () => {
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-size'), '0.015');
    type(box('perps-ticket-price'), '60000');
    await act(async () => button('Review long')!.click());
    const refusal = () => ticket().querySelector('[role="alert"]')?.textContent;
    expect(refusal()).toBe('Amount must be a multiple of 0.01.');
    type(box('perps-ticket-size'), '0.01');
    type(box('perps-ticket-price'), '60000.05');
    await act(async () => button('Review long')!.click());
    expect(refusal()).toBe('Price must be a multiple of 0.1.');
    expect(ticket().querySelector('[role="dialog"]')).toBeNull();
  });

  it('keeps size from my risk, the slippage cap, the label, the margin asset and the checklist behind one More order options key (#12898)', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    render(perps());
    const more = () => ticket().querySelector('[data-testid="venue-ticket-more"]');
    const labels = () => [...ticket().querySelectorAll('input, select, button')].map(labelOf);
    expect(more()).toBeNull();
    expect(labels()).not.toContain('Size from my risk');
    expect(labels()).not.toContain('Label (optional)');
    expect(labels()).not.toContain('Margin asset');
    // The order's own fields stay in view.
    expect(box('perps-ticket-size')).not.toBeNull();
    expect(box('perps-ticket-price')).not.toBeNull();
    expect(labels()).toContain('Take profit (optional)');
    expect(labels()).toContain('Stop loss (optional)');
    press('More order options');
    expect(button('More order options')!.getAttribute('aria-expanded')).toBe('true');
    expect(labels()).toEqual(expect.arrayContaining(['Size from my risk', 'Label (optional)', 'Margin asset']));
    expect(more()!.contains(button('Checklist settings')!)).toBe(true);
    // The slippage cap belongs to a market order: listed there once Market is chosen.
    expect(more()!.querySelector('[data-testid="venue-slippage-cap"]')).toBeNull();
    chooseType('Market');
    expect(more()!.querySelector('[data-testid="venue-slippage-cap"]')).not.toBeNull();
    // What was set behind the key holds when it closes.
    const field = (name: string) => [...ticket().querySelectorAll<HTMLInputElement>('input')].find((el) => labelOf(el).startsWith(name))!;
    type(field('Label'), 'swing');
    press('More order options');
    expect(more()).toBeNull();
    press('More order options');
    expect(field('Label').value).toBe('swing');
  });

  it('Clear empties the size, the price, the exits and the label, and keeps the side and the order type; nothing is sent', () => {
    render(perps());
    chooseType('Limit');
    press('Short');
    type(box('perps-ticket-size'), '0.1');
    type(box('perps-ticket-price'), '60000');
    const field = (name: string) => [...ticket().querySelectorAll<HTMLInputElement>('input')].find((el) => labelOf(el).startsWith(name))!;
    type(field('Stop loss'), '61000');
    press('More order options');
    type(field('Label'), 'swing');
    press('Clear');
    expect(box('perps-ticket-size').value).toBe('');
    expect(box('perps-ticket-price').value).toBe('');
    expect(field('Stop loss').value).toBe('');
    expect(field('Label').value).toBe('');
    expect(button('Review short')).toBeDefined();
    expect(types().dataset.value).toBe('limit');
    expect(ticket().querySelector('[role="dialog"]')).toBeNull();
  });

  it('trading hotkeys work on the full desk after closing the shortcuts: Shift+Q focuses size, Shift+S prepares a short limit at the bid, and F holds flatten (#12593)', async () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    render(perps());
    // Open the settings key's Keyboard shortcuts → Trading, then close the dialog.
    pick(host.querySelector('[data-testid="perps-settings-key"]'), 'perps-menu-shortcuts');
    act(() => document.querySelector<HTMLButtonElement>('[data-testid="perps-shortcuts-tab-trading"]')!.click());
    const shortcuts = document.querySelector<HTMLElement>('[data-testid="perps-shortcuts"]')!;
    expect(shortcuts.textContent).toContain('Edit the size');
    act(() => shortcuts.querySelector<HTMLButtonElement>('button[aria-label="Close keyboard shortcuts"]')!.click());
    expect(document.querySelector('[data-testid="perps-shortcuts"]')).toBeNull();
    // Click a blank part of the desk (focus on body): the hidden chart tool flyouts must not block trading keys.
    (document.activeElement as HTMLElement | null)?.blur?.();

    const pressKey = (code: string, opts: { shift?: boolean; up?: boolean } = {}) =>
      act(async () => {
        document.body.dispatchEvent(
          new KeyboardEvent(opts.up ? 'keyup' : 'keydown', {
            code,
            key: code.slice(3).toLowerCase(),
            shiftKey: opts.shift ?? false,
            bubbles: true,
            cancelable: true,
          }),
        );
      });

    await pressKey('KeyQ', { shift: true });
    expect(document.activeElement).toBe(box('perps-ticket-size'));
    box('perps-ticket-size').blur();

    await pressKey('KeyS', { shift: true });
    expect(button('Review short')).toBeDefined();
    expect(types().dataset.value).toBe('limit');
    expect(box('perps-ticket-price').value).toBe('59999.9');

    const flatten = host.querySelector<HTMLButtonElement>('[data-testid="venue-flatten"] button')!;
    await pressKey('KeyF');
    expect(flatten.getAttribute('data-holding')).toBe('true');
    await pressKey('KeyF', { up: true });
    expect(flatten.hasAttribute('data-holding')).toBe(false);

    // An actually open chart flyout still blocks trading keys until closed.
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="perps-chart-studies"]')!.click());
    expect(host.querySelector<HTMLElement>('[data-testid="perps-fly-studies"]')!.hidden).toBe(false);
    await pressKey('KeyQ', { shift: true });
    expect(document.activeElement).not.toBe(box('perps-ticket-size'));
    await pressKey('KeyF');
    expect(flatten.hasAttribute('data-holding')).toBe(false);
  });
});
