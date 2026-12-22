// @vitest-environment happy-dom
import { mockState, host, render, perps, blotter, ordersInHistory } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import { savePreferences } from '../../../../../shared/preferences';
import type { VenueOrder } from '../../../venue-api';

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
      '0x51': 'Stop loss at 1,455: armed (mark price)',
      '0x7b': 'Take profit at 1,679: armed (mark price)',
      '0x52': 'Stop loss at 1,455: triggered (mark price)',
      '0x7c': 'Take profit at 1,679: triggered (mark price)',
      '0x99': 'Market',
    };
    const recent = host.querySelector('[data-testid="perps-recent-orders"]')!;
    for (const [id, words] of Object.entries(expected)) expect(typeOf(recent, id), id).toBe(words);
    ordersInHistory();
    const history = blotter().querySelector('[data-testid="perps-recent-orders"]')!;
    for (const [id, words] of Object.entries(expected)) expect(typeOf(history, id), id).toBe(words);
  });

  // Catches: a stop that fired now standing hours down the history under the time it was placed; the wire carries both times and types accept either.
  it('gives a stop that fired the time it fired, above orders placed since it was, and says when it was placed', () => {
    const since = { ...row({ venueClientOrderId: '0x99', status: 'filled', filled: '0.03' }), placedAt: '2026-12-05T04:00:00Z' };
    mockState.recent = [
      since,
      row({
        venueClientOrderId: '0x52',
        status: 'filled',
        filled: '0.03',
        trigger: { ...trigger('stop_loss', '1455', 'triggered'), triggeredAt: '2026-12-05T06:30:00Z' } as VenueOrder['trigger'],
        origin: 'stop',
      }),
    ];
    mockState.orders = [];
    render(perps());
    const rows = [...host.querySelectorAll('[data-testid="perps-recent-orders"] tr[data-client-order-id]')];
    expect(rows.map((one) => one.getAttribute('data-client-order-id'))).toEqual(['0x52', '0x99']);
    const at = rows[0]!.querySelector('td[data-cell="time"] time')!;
    expect(at.getAttribute('datetime')).toBe('2026-12-05T06:30:00Z');
    expect(at.getAttribute('title')).toMatch(/^Fired .+, placed .+/);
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
    expect(typeOf(recent, '0x51')).toBe(`Stop loss at ${HIDDEN_MASK}: armed (mark price)`);
  });
});
