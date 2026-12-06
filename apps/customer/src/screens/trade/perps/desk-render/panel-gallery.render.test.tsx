// @vitest-environment happy-dom
import { host, root, render, perps, press, key, pick, typeInto, tabTo, setRoot } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';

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

  it('with the order panel removed the open order is still listed, and Long on the book opens the ticket over the desk', () => {
    render(perps());
    remove('perps-ticket');
    expect(panels()).toEqual(TRADE.filter((id) => id !== 'perps-ticket'));
    tabTo('Open orders');
    expect(host.querySelector('[data-testid="venue-blotter"]')?.textContent).toContain('55,000');
    press(host.querySelector('[data-testid="perps-book-long"]'));
    expect(panels()).toEqual(TRADE.filter((id) => id !== 'perps-ticket'));
    expect(host.querySelector('[data-testid="perps-floating-ticket"] [data-testid="venue-ticket"]')).not.toBeNull();
    // It opens filled with the ladder's size.
    const values = [...host.querySelectorAll<HTMLInputElement>('[data-testid="venue-ticket"] input')].map((el) => el.value);
    expect(values).toContain('0.01');
  });

  it('with no positions panel the orders panel lists the resting order (#12820)', () => {
    render(perps());
    remove('perps-blotter');
    expect(panels()).toEqual(TRADE.filter((id) => id !== 'perps-blotter'));
    const open = host.querySelector('[data-testid="perps-orders"] [data-testid="venue-blotter-orders"]');
    expect(open?.textContent).toContain('BTC-PERP');
    expect(open?.textContent).toContain('55,000');
  });

  it('a press outside closes the new-layout chooser and the gallery', () => {
    render(perps());
    for (const [opener, box] of [
      ['perps-layout-add', 'perps-presets'],
      ['perps-panel-add', 'perps-gallery'],
    ]) {
      press(host.querySelector(`[data-testid="${opener}"]`));
      const shown = () => host.querySelector(`[data-testid="${box}"]`);
      act(() => shown()!.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true })));
      expect(shown(), box).not.toBeNull();
      act(() =>
        host.querySelector('[data-testid="perps-chart"]')!.dispatchEvent(new Event('pointerdown', { bubbles: true, composed: true })),
      );
      expect(shown(), box).toBeNull();
    }
  });

  it('on a computer, with no Order panel, an order opens the ticket over the desk; it keeps what is typed when closed (#12731)', () => {
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1440);
    try {
      render(perps());
      remove('perps-ticket');
      const float = () => host.querySelector<HTMLElement>('[data-testid="perps-floating-ticket"]');
      press(host.querySelector('[data-testid="perps-book-long"]'));
      expect(panels()).toEqual(TRADE.filter((id) => id !== 'perps-ticket'));
      const size = [...float()!.querySelectorAll<HTMLInputElement>('[data-testid="venue-ticket"] input')].find(
        (el) => el.value === '0.01',
      )!;
      typeInto(size, '0.25');
      act(() => void document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })));
      expect(float()).toBeNull();
      key({ key: 'b', code: 'KeyB' });
      expect(float()!.contains(size)).toBe(true);
      expect(size.value).toBe('0.25');
      // The trading keys still work beside it.
      key({ key: 's', code: 'KeyS' });
      expect(float()!.querySelector('[data-lit-part="sides"] button[aria-pressed="true"]')?.textContent).toBe('Short');
      act(() => void document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
      expect(float()).toBeNull();
    } finally {
      width.mockRestore();
    }
  });

  it('Start from scratch opens only the positions and orders, and the gallery to add the rest', () => {
    render(perps());
    press(host.querySelector('[data-testid="perps-layout-add"]'));
    press(host.querySelector('[data-testid="perps-preset-scratch"]'));
    expect(host.querySelector('[data-testid="perps-gallery"]')).not.toBeNull();
    expect(panels()).toEqual(['perps-blotter']);
    press(card('chart'));
    expect(panels()).toContain('perps-chart');
  });

  it('a panel moves from its menu, trading places with the one beside it', () => {
    render(perps());
    pick(host.querySelector('[data-testid="perps-blotter"] button[aria-label="Panel menu"]'), 'perps-blotter-move-top');
    // The positions under the recent orders trade places with them.
    expect(panels()).toEqual(['perps-account', 'perps-markets', 'perps-chart', 'perps-blotter', 'perps-orders', 'perps-ticket']);
  });
});
