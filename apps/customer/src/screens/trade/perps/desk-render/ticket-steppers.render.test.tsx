// @vitest-environment happy-dom
import { mockState, root, render, perps } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { box, press, chooseType, type } from '../testing/ticket.test-util';

describe('/trade/perps, the ticket’s steppers, bid and ask, estimate block and Clear key', () => {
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
