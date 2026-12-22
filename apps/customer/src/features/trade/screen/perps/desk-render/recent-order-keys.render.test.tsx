// @vitest-environment happy-dom
import { mockState, signed, host, render, perps } from '../testing/desk-render.test-util';
import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { VenueOrder } from '../../../venue-api';

const RESTING = `0x${'5'.repeat(32)}`;
const STOP = `0x${'6'.repeat(32)}`;
const FILLED = `0x${'7'.repeat(32)}`;

describe('The keys on an order that still rests in Recent orders', () => {
  const row = (order: Partial<VenueOrder>) => ({
    order: { ...mockState.orders[0]!, ...order } as VenueOrder,
    placedAt: '2026-11-24T10:00:00Z',
  });
  const keyOf = (id: string, name: string) =>
    [...host.querySelectorAll<HTMLButtonElement>(`[data-testid="perps-recent-orders"] tr[data-client-order-id="${id}"] button`)].find(
      (key) => key.textContent === name,
    );
  const press = (id: string, name: string) => act(async () => keyOf(id, name)!.click());

  beforeEach(() => {
    const mode = mockState.mode as { status: object };
    mockState.mode = { ...mode, status: { ...mode.status, cancelsPerAction: 20 } };
    mockState.recent = [
      row({ venueClientOrderId: RESTING, status: 'partially_filled', filled: '0.04', remaining: '0.06' }),
      row({
        venueClientOrderId: STOP,
        side: 'sell',
        type: 'market',
        reduceOnly: true,
        trigger: { price: '50000', source: 'mark', role: 'stop_loss', state: 'waiting', triggeredAt: null, failure: null },
      }),
      row({ venueClientOrderId: FILLED, status: 'filled', filled: '0.1', remaining: '0' }),
    ];
    render(perps());
  });

  // Catches: a resting order that a trader reads in Recent orders and must look up in a second table to cancel, or a cancel there that goes out twice; the wiring from a row to the one cancel is not typed.
  it('cancels an ordinary order on the first press, once, and holds the key while it is on its way', async () => {
    expect(keyOf(RESTING, 'Cancel')!.getAttribute('aria-label')).toBe('Cancel Buy 0.06 BTC-PERP at 55,000');
    await press(RESTING, 'Cancel');
    expect(signed.mock.calls.map(([intent]) => intent)).toEqual([
      { kind: 'cancel_orders', orders: [{ symbol: 'BTC-PERP', venueClientOrderId: RESTING }] },
    ]);
    expect(keyOf(RESTING, 'Cancel')!.disabled).toBe(true);
    await press(RESTING, 'Cancel');
    expect(signed).toHaveBeenCalledTimes(1);
  });

  // Catches: a stop taken off a position by one press in Recent orders, when every other place asks first.
  it('sends nothing for a stop on the first press, and gives a finished order no key', async () => {
    await press(STOP, 'Cancel');
    expect(signed).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="order-cancel-problem"]')?.textContent).toBeTruthy();
    expect(keyOf(FILLED, 'Cancel')).toBeUndefined();
    expect(keyOf(FILLED, 'Edit')).toBeUndefined();
  });

  // Catches: an Edit key in Recent orders that opens the change of another row, or none.
  it('opens the change of that order', async () => {
    await press(RESTING, 'Edit');
    const change = document.querySelector('[data-testid="venue-edit"]');
    expect(change).not.toBeNull();
    expect([...change!.querySelectorAll('input')].map((box) => box.value)).toContain('0.06');
  });
});
