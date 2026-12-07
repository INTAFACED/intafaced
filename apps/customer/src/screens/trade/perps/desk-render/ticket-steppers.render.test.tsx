// @vitest-environment happy-dom
import { render, perps } from '../testing/desk-render.test-util';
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
});
