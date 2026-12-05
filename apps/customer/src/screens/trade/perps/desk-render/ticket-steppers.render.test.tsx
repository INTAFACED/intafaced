// @vitest-environment happy-dom
import { mockState, root, render, today, perps } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { ticket, button, box, press, chooseType, type, NEW_PARTS, NEW_KEYS } from '../testing/ticket.test-util';

describe('/trade/perps, the ticket’s steppers, bid and ask, estimate block and Clear key', () => {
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
});
