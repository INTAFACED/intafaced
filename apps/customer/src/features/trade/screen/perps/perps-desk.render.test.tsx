// @vitest-environment happy-dom
import { mockState, deskState, root, render, perps, blotter, tabTo, host } from './testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { VenueOrder, VenueUp } from '../../venue-api';
import { savePreferences } from '../../../../shared/preferences';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import { ticket, button, box, press, chooseType, type } from './testing/ticket.test-util';

const candle = (hour: number, open: string, close: string) => ({
  openAt: `2026-12-01T0${hour}:00:00.000Z`,
  openPrice: open,
  highPrice: close,
  lowPrice: open,
  closePrice: close,
  baseVolume: '3',
});

describe('/trade/perps, the chart', () => {
  it('draws a resting limit order as a line at its price with its size, with no position held (#12223)', () => {
    mockState.positions = [];
    mockState.candles = { 'BTC-PERP': [candle(1, '58000', '58500'), candle(2, '58500', '59000'), candle(3, '59000', '60030')] };
    mockState.orders = [
      mockState.orders[0]!,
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
    expect(shown).toEqual(expect.arrayContaining(['59000.0', '54000.0', '55000', '60030', '58000']));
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
    expect(ids()).toEqual(['0xdef', '0xabc']);
    const chip = orders.querySelector('tr[data-client-order-id="0xdef"] td[data-cell="status"][data-status="canceled"] > bdi');
    expect(chip?.textContent).not.toBe('');
    expect(orders.querySelector('tr[data-client-order-id="0xabc"] td[data-status="open"]')).not.toBeNull();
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
    const total = (n: string, c = 'total') =>
      recent.querySelector(`[data-client-order-id$="${n}"] [data-cell="${c}"]`)?.textContent?.trim();
    expect(headers).toContain('Total cost');
    expect([total('105'), total('106'), total('104'), total('105', 'realised')]).toEqual(['20.04', '—', '—', '—']);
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

    act(() => statusButton!.click());
    expect(head('Status').getAttribute('aria-sort')).toBe('ascending');
    expect(head('Status').querySelector('.lt-arrow-up')).not.toBeNull();
    expect(ids()).toEqual(['0xc0ffee', '0xf222', '0xf111']);

    act(() => head('Status').querySelector<HTMLButtonElement>('button.lt-sort')!.click());
    expect(head('Status').getAttribute('aria-sort')).toBe('descending');
    expect(head('Status').querySelector('.lt-arrow-down')).not.toBeNull();
    expect(ids()).toEqual(['0xf222', '0xf111', '0xc0ffee']);

    act(() => head('Avg fill price').querySelector<HTMLButtonElement>('button.lt-sort')!.click());
    expect(head('Avg fill price').getAttribute('aria-sort')).toBe('descending');
    expect(ids()).toEqual(['0xf111', '0xf222', '0xc0ffee']);
    act(() => head('Avg fill price').querySelector<HTMLButtonElement>('button.lt-sort')!.click());
    expect(head('Avg fill price').getAttribute('aria-sort')).toBe('ascending');
    expect(ids()).toEqual(['0xf222', '0xf111', '0xc0ffee']);

    act(() => head('Limit').querySelector<HTMLButtonElement>('button.lt-sort')!.click());
    expect(head('Limit').getAttribute('aria-sort')).toBe('descending');
    expect(ids()[0]).toBe('0xc0ffee');
  });
});

describe('/trade/perps, the ticket’s steppers, bid and ask, estimate block and Clear key', () => {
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
    expect(cost().getAttribute('data-value')).toBe('600.6');
    expect(cost().textContent).toBe('600.60 USDC');
    const marginRow = () =>
      [...ticket().querySelectorAll('[data-testid="venue-ticket-summary"] .lt-kv-row, [data-testid="venue-ticket-summary"] div')].find(
        (row) => row.textContent?.startsWith('Margin at 10x'),
      );
    expect(marginRow()?.textContent).toBe('Margin at 10x600.00 USDC');
    act(() => savePreferences({ hideBalances: true }));
    expect(available().textContent).toBe(`Margin available ${HIDDEN_MASK}`);
    expect(marginRow()?.textContent).toBe(`Margin at 10x${HIDDEN_MASK}`);
    expect(cost().textContent).toBe(HIDDEN_MASK);
    expect(ticket().querySelector('[data-testid="venue-ticket-summary"]')?.textContent).toContain('6,000.00 USDC');
    act(() => root!.unmount());
    mockState.positions = [];
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-size'), '0.1');
    type(box('perps-ticket-price'), '60000');
    expect(cost().getAttribute('data-value')).toBeNull();
    expect(cost().textContent).toBe('At review');
  });

  it('an order that costs more margin than is free says so directly above Review and turns it off (#15533); a reduce or an unread balance is never held (#12898)', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    mockState.balances = [
      { asset: 'USDC', free: '0', locked: '0', total: '0' },
      { asset: 'USDC-PERP', free: '600.6', locked: '0', total: '600.6' },
    ];
    render(perps());
    chooseType('Limit');
    const short = () => ticket().querySelector('[data-testid="venue-margin-short"]');
    const review = () => button('Review long')!;
    type(box('perps-ticket-price'), '60000');
    type(box('perps-ticket-size'), '0.1');
    expect(short()).toBeNull();
    expect(review().disabled).toBe(false);
    type(box('perps-ticket-size'), '0.11');
    expect(short()?.getAttribute('data-short')).toBe('60.06');
    expect(short()?.textContent).toBe('Not enough margin for this order: it needs 60.06 USDC more. Add money');
    expect(short()?.querySelector('a')?.getAttribute('href')).toBe(`${location.pathname}?open=account`);
    expect(review().disabled).toBe(true);
    expect(short()?.nextElementSibling?.contains(review())).toBe(true);
    expect(review().getAttribute('aria-describedby')).toBe(short()?.id);
    act(() => (ticket().querySelector('[role="checkbox"], input[type="checkbox"]') as HTMLElement).click());
    expect(short()).toBeNull();
    expect(review().disabled).toBe(false);
    act(() => root!.unmount());
    sessionStorage.clear();
    render(perps());
    chooseType('Limit');
    press('Short');
    type(box('perps-ticket-price'), '60000');
    type(box('perps-ticket-size'), '0.5');
    expect(short()).toBeNull();
    expect(button('Review short')!.disabled).toBe(false);
    act(() => root!.unmount());
    sessionStorage.clear();
    mockState.balances = null;
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-price'), '60000');
    type(box('perps-ticket-size'), '0.11');
    expect(short()).toBeNull();
    expect(review().disabled).toBe(false);
    act(() => root!.unmount());
    sessionStorage.clear();
    mockState.balances = [{ asset: 'USDC', free: '5000', locked: '0', total: '5000' }];
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-price'), '60000');
    type(box('perps-ticket-size'), '0.11');
    expect(short()).toBeNull();
    expect(ticket().querySelector('[data-testid="perps-ticket-available"]')?.getAttribute('data-value')).toBeNull();
    expect(review().disabled).toBe(false);
    act(() => root!.unmount());
    sessionStorage.clear();
    mockState.balances = [];
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-price'), '60000');
    type(box('perps-ticket-size'), '0.11');
    expect(short()).not.toBeNull();
    expect(ticket().querySelector('[data-testid="perps-ticket-available"]')?.getAttribute('data-value')).toBe('0');
    expect(review().disabled).toBe(true);
  });

  // Catches: the ticket working from the balance that may leave the account while the exchange says what may be traded (#16689), and a
  // Max that the ticket then refuses for its fee; every number on the way is a valid amount.
  it('with a position open, each side offers what the exchange says it may open, and Max is not held back', () => {
    mockState.best = { bid: '46780', ask: '46794' };
    mockState.balances = [{ asset: 'USDC-PERP', free: '9.884569', locked: '9.3588', total: '19.243369' }];
    mockState.positions = [
      {
        ...mockState.positions[0]!,
        size: '0.002',
        entryPrice: '46812',
        markPrice: '46794',
        marginMode: 'cross',
        margin: '4.6794',
        leverageBps: 200_000,
      },
    ];
    mockState.markets = mockState.markets.map((one) => (one.symbol === 'BTC-PERP' ? { ...one, lotSize: '0.00001' } : one));
    mockState.room = {
      symbol: 'BTC-PERP',
      leverageBps: 200_000,
      markPrice: '46794',
      buy: { margin: '14.552934', size: '0.00622' },
      sell: { margin: '23.911734', size: '0.01022' },
    };
    render(perps());
    chooseType('Market');
    for (const [side, margin, size] of [
      ['Long', '14.55', '0.00622'],
      ['Short', '23.91', '0.01022'],
    ] as const) {
      press(side);
      expect(ticket().querySelector('[data-testid="perps-ticket-available"]')?.textContent).toContain(`Margin available ${margin}`);
      expect(ticket().textContent).toContain(`Largest now: ${size} BTC`);
      type(box('perps-ticket-size'), size);
      expect(ticket().querySelector('[data-testid="venue-margin-short"]')).toBeNull();
      expect(button(`Review ${side.toLowerCase()}`)!.disabled).toBe(false);
      type(box('perps-ticket-size'), '0.02');
      expect(ticket().querySelector('[data-testid="venue-margin-short"]')).not.toBeNull();
      type(box('perps-ticket-size'), '');
    }
  });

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
    expect(cost.getAttribute('data-value')).toBe('118.059');
    expect(cost.textContent).toBe('118.06 USDC');
    const summary = ticket().querySelector('[data-testid="venue-ticket-summary"]')!.textContent;
    expect(summary).toContain('Margin at 5x118.00 USDC');
    expect(ticket().querySelector('[data-testid="perps-ticket-available"]')?.textContent).toBe('Margin available 3,000 USDC');
  });

  it('J-derivatives-01 #6: typing a size on a cross market shows a liquidation price in the ticket, before any review', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    mockState.positions = [];
    mockState.markets = mockState.markets.map((m) => ({
      ...m,
      marginModes: ['cross', 'isolated'],
      maintenanceMarginRate: { known: true, value: '0.025' },
    }));
    mockState.leverage = { symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'cross' };
    mockState.read = (key) =>
      key.startsWith('perps-account-summary:')
        ? {
            data: {
              asOf: '2026-11-24T00:00:00Z',
              value: {
                asset: 'USDC',
                equity: '100',
                free: '100',
                withdrawable: '100',
                usedMargin: '0',
                maintenanceMargin: '0',
                marginRatio: { known: false },
                crossAvailable: { known: true, value: '100' },
              },
            },
            failure: null,
            reload: vi.fn(),
          }
        : undefined;
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-size'), '0.01');
    type(box('perps-ticket-price'), '59000');
    const row = [...ticket().querySelectorAll('[data-testid="venue-ticket-summary"] [data-slot="key-value-row"]')].find((r) =>
      r.textContent?.startsWith('Liquidation, est.'),
    );
    expect(row?.querySelector('dd bdi')?.textContent).toMatch(/^50,2\d\d\.\d$/);
    expect(row?.querySelector('.lt-kv-note')?.textContent).toContain('With your whole account behind it');
    expect(row?.textContent).not.toContain('At review');
  });

  it('#14642: with no maintenance rate published, the ticket names that gap rather than a review it cannot reach', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    mockState.positions = [];
    mockState.leverage = { symbol: 'BTC-PERP', leverageBps: 50_000, marginMode: 'cross' };
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-size'), '0.01');
    type(box('perps-ticket-price'), '59000');
    expect(ticket().querySelector('[data-testid="venue-ticket-summary"]')!.textContent).toContain(
      'Liquidation, est.Not published: the venue gives no maintenance rate',
    );
  });
});

describe('/trade/futures on a test venue', () => {
  // Catches: a "TEST" badge, title or venue name back on the futures ticket: customer screens show no visible "TEST", isolation stays on the record; nothing in types or lint reads what the desk draws.
  it('the ticket shows no visible "TEST" while the venue record keeps test: true (#15928)', () => {
    const status: VenueUp = {
      ...(mockState.mode as { status: VenueUp }).status,
      venue: { id: 'test-venue', displayName: 'Venue simulator', proofLevel: 'simulator' },
      test: true,
    };
    mockState.mode = { mode: 'on', status, reload: vi.fn() };
    render(perps());
    const seen = [ticket().textContent ?? '', ...[...ticket().querySelectorAll('[title]')].map((e) => e.getAttribute('title') ?? '')].join(
      ' ',
    );
    expect(seen).not.toMatch(/\btest\b/i);
    expect(host.querySelectorAll('[data-testid="venue-test"]')).toHaveLength(0);
    expect(status.test).toBe(true);
  });
});
