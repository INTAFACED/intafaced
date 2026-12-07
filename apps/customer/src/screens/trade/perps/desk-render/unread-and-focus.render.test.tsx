// @vitest-environment happy-dom
// A positions read with no answer is never shown as no positions, the desk draws itself while its markets are read, and
// each dialog gives focus back to what opened it.
import { mockState, host, root, render, perps, press, pick, tabTo, blotter } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';

describe('/trade/perps with reads that have not answered', () => {
  it('a failed, a slow and an empty positions read each say something different; a failed one never offers Flatten', async () => {
    mockState.orders = [];
    const recorded = (await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 3 })).positions;
    expect(recorded.map((p) => p.symbol)).toEqual(['ETH-PERP']);
    const positionsPanel = () => blotter().querySelector('[data-testid="venue-positions"]')!;
    const flatten = () => host.querySelector('[data-testid="perps-totals"] [data-testid="venue-flatten"]');

    mockState.positions = recorded;
    mockState.positionsRead = 'failed';
    render(perps());
    tabTo('Positions');
    const failed = positionsPanel().textContent ?? '';
    expect(positionsPanel().querySelector('[data-testid="venue-read-problem"]')?.textContent).toContain('TEST positions down');
    expect(failed).not.toContain('No open position');
    expect(positionsPanel().querySelector('[data-testid="perps-empty-positions"]')).toBeNull();
    expect(flatten()?.querySelector('button')?.getAttribute('aria-disabled')).toBe('true');
    expect(flatten()?.textContent).toContain('could not be read');
    expect(flatten()?.textContent).not.toContain('0 positions');
    expect(host.querySelector('[data-testid="perps-book-orders"]')?.textContent).toContain('Position not read');
    expect(host.querySelector('[data-testid="perps-book-orders"]')?.textContent).not.toContain('No position');

    mockState.positionsRead = 'loading';
    act(() => root!.render(perps()));
    const slow = positionsPanel().textContent ?? '';
    expect(positionsPanel().querySelector('[data-testid="venue-positions-loading"]')?.textContent).toBe(
      'Reading your positions from TEST Venue…',
    );
    expect(slow).not.toContain('No open position');
    expect(positionsPanel().querySelector('[data-testid="venue-read-problem"]')).toBeNull();

    mockState.positions = [];
    mockState.positionsRead = 'ok';
    act(() => root!.render(perps()));
    const empty = positionsPanel().textContent ?? '';
    expect(positionsPanel().querySelector('[data-testid="perps-empty-positions"] p')?.textContent).toBe('No open position on the venue.');
    expect(new Set([failed, slow, empty]).size).toBe(3);

    // Failed with the last rows kept: the rows stay, with their time, under the failure.
    mockState.positions = recorded;
    mockState.positionsRead = 'failed-kept';
    act(() => root!.render(perps()));
    expect(positionsPanel().querySelector('tr[data-symbol="ETH-PERP"]')).not.toBeNull();
    expect(positionsPanel().querySelector('[data-testid="venue-read-problem"]')?.textContent).toContain('TEST positions down');
    expect(positionsPanel().querySelector('[data-testid="venue-as-of"]')).not.toBeNull();
  });

  it('while the markets are read, the perp desk shows its own skeleton, never the old futures page', () => {
    mockState.marketsPending = true;
    render(perps());
    expect(host.querySelector('[data-testid="venue-markets-reading"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="venue-gated-list"]')).toBeNull();
    expect(host.textContent).not.toContain('Futures on venue');
  });

  it('a markets read that failed shows the venue’s problem and the gated list with each reason, never the old page’s header', () => {
    mockState.marketsStale = true;
    render(perps());
    expect(host.querySelector('[data-testid="venue-read-problem"]')).not.toBeNull();
    expect(host.querySelectorAll('[data-testid="venue-gated-list"] [data-testid="venue-gate"]')).toHaveLength(3);
    expect(host.querySelector('[data-testid="venue-markets-reading"]')).toBeNull();
    expect(host.textContent).not.toContain('Futures on venue');
  });
});

describe('/trade/perps gives focus back when a dialog closes', () => {
  it('closing Settings, Connect mobile device or Keyboard shortcuts gives focus back to the settings key', () => {
    render(perps());
    const settingsKey = host.querySelector<HTMLButtonElement>('[data-testid="perps-settings-key"]')!;
    for (const [item, dialog] of [
      ['perps-menu-settings', 'perps-settings'],
      ['perps-menu-connect-device', 'connect-device'],
      ['perps-menu-shortcuts', 'perps-shortcuts'],
    ] as const) {
      pick(settingsKey, item);
      const open = document.querySelector<HTMLDialogElement>(`[data-testid="${dialog}"]`)!;
      expect(open, dialog).not.toBeNull();
      open.querySelector<HTMLButtonElement>('header button')!.focus();
      act(() => void open.dispatchEvent(new Event('cancel', { cancelable: true })));
      expect(document.querySelector(`[data-testid="${dialog}"]`), dialog).toBeNull();
      expect(document.activeElement, dialog).toBe(settingsKey);
    }
  });

  it('the floating ticket’s close key gives focus back to the key that opened it', () => {
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1440);
    try {
      render(perps());
      pick(host.querySelector('[data-testid="perps-ticket"] button[aria-label="Panel menu"]'), 'perps-ticket-remove');
      const long = host.querySelector<HTMLButtonElement>('[data-testid="perps-book-long"]')!;
      long.focus();
      press(long);
      const float = host.querySelector<HTMLElement>('[data-testid="perps-floating-ticket"]')!;
      const close = float.querySelector<HTMLButtonElement>('button[aria-label="Close order ticket"]')!;
      close.focus();
      press(close);
      expect(host.querySelector('[data-testid="perps-floating-ticket"]')).toBeNull();
      expect(document.activeElement).toBe(long);
    } finally {
      width.mockRestore();
    }
  });
});
