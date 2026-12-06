// @vitest-environment happy-dom
import { host, render, perps, press, key } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';

// The layout keys wait while a dialog is open over the desk: an order review keeps the layout it opened on.

const shownTab = () => host.querySelector('[data-testid="perps-layouts"] [aria-current="true"]')?.textContent;

describe("/trade/perps's layout keys beside a dialog", () => {
  it('Alt with an arrow, a number or N does nothing while a dialog is open over the desk, such as an order review (#13354)', () => {
    render(perps());
    press(host.querySelector('[data-testid="perps-layout-chart-focus"] .tab-main'));
    expect(shownTab()).toBe('Chart focus');
    const review = document.createElement('dialog');
    review.setAttribute('open', '');
    review.append(document.createElement('button'));
    document.body.append(review);
    for (const target of [window, review.querySelector('button')!]) {
      const at = (init: KeyboardEventInit) => act(() => target.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init })));
      at({ key: 'ArrowRight', code: 'ArrowRight', altKey: true });
      at({ key: '¡', code: 'Digit1', altKey: true });
      at({ key: 'ñ', code: 'KeyN', altKey: true });
      expect(shownTab()).toBe('Chart focus');
      expect(host.querySelector('[data-testid="perps-presets"]')).toBeNull();
    }
    // Once it closes, the keys switch again.
    review.remove();
    key({ key: '¡', code: 'Digit1', altKey: true });
    expect(shownTab()).toBe('Trade');
  });
});
