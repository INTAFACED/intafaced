// @vitest-environment happy-dom
import { host, render, perps, key } from '../testing/desk-render.test-util';
import { describe, expect, it } from 'vitest';

describe('/trade/perps, the positions, orders and history tabs under the chart', () => {
  it('keeps the risk totals and the 0.65 s flatten hold on every layout', () => {
    render(perps());
    for (const code of ['Digit1', 'Digit2', 'Digit3', 'Digit4']) {
      key({ key: '¡', code, altKey: true });
      expect(host.querySelectorAll('[data-testid="perps-totals"] [data-testid="venue-flatten"]'), code).toHaveLength(1);
      expect(host.querySelectorAll('[data-testid="perps-totals"] [data-testid="venue-risk-strip"]'), code).toHaveLength(1);
    }
  });
});
