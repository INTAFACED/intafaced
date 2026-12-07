// @vitest-environment happy-dom
import { host, root, render, perps, press, pick, typeInto, setRoot } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';

describe("/trade/perps's panel gallery", () => {
  const panels = () =>
    [...host.querySelectorAll('[data-testid="perps-frame"] section.pd-panel')].map((el) => el.getAttribute('data-testid'));

  const TRADE = ['perps-account', 'perps-markets', 'perps-chart', 'perps-orders', 'perps-blotter', 'perps-ticket'];

  const card = (type: string) => host.querySelector<HTMLButtonElement>(`[data-testid="perps-gallery-${type}"]`)!;

  const remove = (testId: string) =>
    pick(host.querySelector(`[data-testid="${testId}"] button[aria-label="Panel menu"]`), `${testId}-remove`);

  const openGallery = () => press(host.querySelector('[data-testid="perps-panel-add"]'));

  it('a removed panel comes back from the gallery, and the ticket keeps what it holds throughout; kept on the device', () => {
    render(perps());
    const ticket = host.querySelector('[data-testid="venue-ticket"]');
    const size = ticket!.querySelector<HTMLInputElement>('input')!;
    typeInto(size, '0.25');
    remove('perps-markets');
    expect(panels()).toEqual(['perps-account', 'perps-chart', 'perps-orders', 'perps-blotter', 'perps-ticket']);
    openGallery();
    expect(card('order-entry').disabled).toBe(true);
    expect(card('order-entry').textContent).toContain('On the desk');
    press(card('watchlist'));
    expect(panels()).toEqual(TRADE);
    // A card adds its panel and closes the gallery.
    expect(host.querySelector('[data-testid="perps-gallery"]')).toBeNull();
    for (const type of ['depth', 'tape']) {
      openGallery();
      press(card(type));
    }
    openGallery();
    expect(card('watchlist').disabled).toBe(true);
    for (const id of ['perps-depth', 'perps-tape']) expect(panels()).toContain(id);
    expect(host.querySelector('[data-testid="venue-ticket"]')).toBe(ticket);
    expect(size.value).toBe('0.25');
    // Escape inside the gallery closes it and puts focus back on its key.
    const gallery = host.querySelector<HTMLElement>('[data-testid="perps-gallery"]')!;
    act(() => gallery.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(host.querySelector('[data-testid="perps-gallery"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="perps-panel-add"]'));
    const shown = panels();
    act(() => root!.unmount());
    setRoot(null);
    render(perps());
    expect(panels()).toEqual(shown);
  });
});
