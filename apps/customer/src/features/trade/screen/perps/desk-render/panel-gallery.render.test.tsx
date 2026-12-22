// @vitest-environment happy-dom
import { host, root, render, perps, press, key, pick, typeInto, tabTo, setRoot } from '../testing/desk-render.test-util';
import { act } from 'react';
import type { Window as HappyWindow } from 'happy-dom';
import { describe, expect, it, vi } from 'vitest';

describe("/trade/perps's panel gallery", () => {
  const panels = () =>
    [...host.querySelectorAll('[data-testid="perps-frame"] section.pd-panel')].map((el) => el.getAttribute('data-testid'));

  const TRADE = ['perps-account', 'perps-markets', 'perps-chart', 'perps-blotter', 'perps-orders', 'perps-ticket'];

  const card = (type: string) => host.querySelector<HTMLButtonElement>(`[data-testid="perps-gallery-${type}"]`)!;

  const remove = (testId: string) =>
    pick(host.querySelector(`[data-testid="${testId}"] button[aria-label="Panel menu"]`), `${testId}-remove`);

  const openGallery = () => press(host.querySelector('[data-testid="perps-panel-add"]'));

  const pressLongOnTheBook = () => {
    const long = () => host.querySelector('[data-testid="perps-book-long"]');
    if (!long()) press(host.querySelector('[data-testid="venue-book-tape-toggle"]'));
    press(long());
  };

  it('a removed panel comes back from the gallery, and the ticket keeps what it holds throughout; kept on the device', () => {
    render(perps());
    const ticket = host.querySelector('[data-testid="venue-ticket"]');
    const size = ticket!.querySelector<HTMLInputElement>(
      'input[data-testid="perps-ticket-size"], [data-testid="perps-ticket-size"] input',
    )!;
    typeInto(size, '0.25');
    remove('perps-markets');
    expect(panels()).toEqual(TRADE.filter((id) => id !== 'perps-markets'));
    openGallery();
    expect(card('order-entry').getAttribute('aria-disabled')).toBe('true');
    expect(card('order-entry').textContent).toContain('On the desk');
    press(card('watchlist'));
    expect(panels()).toEqual(TRADE);
    expect(host.querySelector('[data-testid="perps-gallery"]')).toBeNull();
    for (const type of ['depth', 'tape']) {
      openGallery();
      press(card(type));
    }
    openGallery();
    expect(card('watchlist').getAttribute('aria-disabled')).toBe('true');
    for (const id of ['perps-depth', 'perps-tape']) expect(panels()).toContain(id);
    expect(host.querySelector('[data-testid="venue-ticket"]')).toBe(ticket);
    expect(size.value).toBe('0.25');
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

  // Catches: the desktop's drawn cards and drag hint reaching the phone, whose gallery stays as it was.
  it.each([
    { on: 'desktop', width: 1440, drawn: true },
    { on: 'phone', width: 390, drawn: false },
  ])('the $on draws its own cards', ({ width, drawn }) => {
    const { happyDOM } = window as typeof window & Pick<HappyWindow, 'happyDOM'>;
    happyDOM.setViewport({ width, height: 900 });
    try {
      render(perps());
      openGallery();
      expect(card('tape').querySelector('.lo-thumb svg.lucide') === null).toBe(drawn);
      expect(card('watchlist').querySelector('.lo-thumb svg.lucide')).toBeNull();
      expect(card('tape').title !== '').toBe(drawn);
    } finally {
      happyDOM.setViewport({ width: 1024, height: 768 });
    }
  });

  it('with the order panel removed the open order is still listed, and Long on the book opens the ticket over the desk', () => {
    render(perps());
    remove('perps-ticket');
    expect(panels()).toEqual(TRADE.filter((id) => id !== 'perps-ticket'));
    tabTo('Open orders');
    expect(host.querySelector('[data-testid="venue-blotter"]')?.textContent).toContain('55,000');
    pressLongOnTheBook();
    expect(panels()).toEqual(TRADE.filter((id) => id !== 'perps-ticket'));
    expect(host.querySelector('[data-testid="perps-floating-ticket"] [data-testid="venue-ticket"]')).not.toBeNull();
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

  it('on a computer, with no Order panel, an order opens the ticket over the desk; it keeps what is typed when closed (#12731)', () => {
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1440);
    try {
      render(perps());
      remove('perps-ticket');
      const float = () => host.querySelector<HTMLElement>('[data-testid="perps-floating-ticket"]');
      pressLongOnTheBook();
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
      key({ key: 's', code: 'KeyS' });
      expect(float()!.querySelector('[data-lit-part="sides"] button[aria-pressed="true"]')?.textContent).toBe('Short');
      act(() => void document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
      expect(float()).toBeNull();
    } finally {
      width.mockRestore();
    }
  });
});
