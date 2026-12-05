// @vitest-environment happy-dom
import { mockState, host, render, perps, blotter, tabTo } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import { savePreferences } from '../../../../shared/preferences';
import type { VenueOrder } from '../../../../features/trade/venue-api';

// A resting stop loss and take profit rest on the venue as market sells; Recent orders and History name each
// by its trigger and the price it fires at, while open and once done, never "Market" with a dash for the limit.
describe('Recent orders and History name a stop loss and a take profit by their trigger', () => {
  const trigger = (role: 'stop_loss' | 'take_profit', price: string, state: 'waiting' | 'triggered') => ({
    price,
    source: 'mark',
    role,
    state,
    triggeredAt: null,
    failure: null,
  });
  const row = (order: Partial<VenueOrder>) => ({
    order: {
      ...mockState.orders[0]!,
      symbol: 'ETH-PERP',
      side: 'sell',
      type: 'market',
      amount: '0.03',
      reduceOnly: true,
      ...order,
    } as VenueOrder,
    placedAt: '2026-12-05T02:00:00Z',
  });
  const typeOf = (list: Element, id: string) => list.querySelector(`tr[data-client-order-id="${id}"] td[data-cell="type"]`)?.textContent;

  it('lists one of each, open and done, with its trigger price, in Recent orders and in History', () => {
    mockState.recent = [
      row({
        venueClientOrderId: '0x51',
        status: 'open',
        price: '1309.5',
        trigger: trigger('stop_loss', '1455', 'waiting'),
        origin: 'stop',
      }),
      row({
        venueClientOrderId: '0x7b',
        status: 'open',
        price: '1511.1',
        trigger: trigger('take_profit', '1679', 'waiting'),
        origin: 'take_profit',
      }),
      row({
        venueClientOrderId: '0x52',
        status: 'filled',
        filled: '0.03',
        price: '1309.5',
        trigger: trigger('stop_loss', '1455', 'triggered'),
        origin: 'stop',
      }),
      row({
        venueClientOrderId: '0x7c',
        status: 'filled',
        filled: '0.03',
        price: '1511.1',
        trigger: trigger('take_profit', '1679', 'triggered'),
        origin: 'take_profit',
      }),
      row({ venueClientOrderId: '0x99', status: 'filled', filled: '0.03', reduceOnly: false }),
    ];
    mockState.orders = [];
    render(perps());
    const expected = {
      '0x51': 'Stop loss: armed, triggers at 1,455 on the mark price',
      '0x7b': 'Take profit: armed, triggers at 1,679 on the mark price',
      '0x52': 'Stop loss: triggered at 1,455 on the mark price',
      '0x7c': 'Take profit: triggered at 1,679 on the mark price',
      '0x99': 'Market',
    };
    const recent = host.querySelector('[data-testid="perps-recent-orders"]')!;
    for (const [id, words] of Object.entries(expected)) expect(typeOf(recent, id), id).toBe(words);
    tabTo('History');
    const history = blotter().querySelector('[data-testid="venue-recent-orders"]')!;
    for (const [id, words] of Object.entries(expected)) expect(typeOf(history, id), id).toBe(words);
  });

  it('with balances hidden, names the stop loss but masks where it triggers', () => {
    mockState.recent = [
      row({
        venueClientOrderId: '0x51',
        status: 'open',
        price: '1309.5',
        trigger: trigger('stop_loss', '1455', 'waiting'),
        origin: 'stop',
      }),
    ];
    mockState.orders = [];
    render(perps());
    act(() => savePreferences({ hideBalances: true }));
    const recent = host.querySelector('[data-testid="perps-recent-orders"]')!;
    expect(typeOf(recent, '0x51')).toBe(`Stop loss: armed, triggers at ${HIDDEN_MASK} on the mark price`);
  });
});
