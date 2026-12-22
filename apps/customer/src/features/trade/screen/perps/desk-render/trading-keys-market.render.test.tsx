// @vitest-environment happy-dom
import { mockState, host, render, perps, press, key, typeInto, signed } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { VenueOrder, VenuePosition } from '../../../venue-api';
import { fieldIn } from '../../futures/ticket.test-util';

const panelMarket = (testId: string) => host.querySelector<HTMLInputElement>(`[data-testid="${testId}"] .pd-panel-search input`)?.value;

describe('the trading keys act on the market of the chart, ladder or asset panel in use', () => {
  const ethLong = (): VenuePosition => ({ ...mockState.positions[0]!, symbol: 'ETH-PERP', size: '2' });
  const ethOrder = (): VenueOrder => ({
    ...mockState.orders[0]!,
    symbol: 'ETH-PERP',
    venueClientOrderId: '0xdef',
    amount: '1',
    remaining: '1',
  });
  function ethChartInUse() {
    mockState.positions = [mockState.positions[0]!, ethLong()];
    mockState.orders = [mockState.orders[0]!, ethOrder()];
    history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP');
    render(perps());
    key({ key: '¡', code: 'Digit3', altKey: true });
    const second = host.querySelector<HTMLInputElement>('[data-testid="perps-chart-2"] .pd-panel-search input')!;
    act(() => second.dispatchEvent(new FocusEvent('focus')));
    typeInto(second, 'eth');
    act(() => second.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    act(() => second.blur());
    expect(panelMarket('perps-chart-2')).toBe('ETH-PERP');
    expect(panelMarket('perps-chart')).toBe('BTC-PERP');
    act(() => host.querySelector('[data-testid="perps-chart-2"]')!.dispatchEvent(new Event('pointerover', { bubbles: true })));
  }
  async function confirmTheReview() {
    await act(async () => void (await vi.advanceTimersByTimeAsync(4_000)));
    const confirm = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Confirm flatten');
    expect(confirm, 'the hold opened the review').toBeDefined();
    expect(signed, 'the hold and its review send nothing').not.toHaveBeenCalled();
    expect(legs()).toEqual([]);
    await act(async () => {
      confirm!.click();
      await vi.advanceTimersByTimeAsync(100);
    });
  }
  async function holdF() {
    vi.useFakeTimers();
    try {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyF', key: 'f', bubbles: true, cancelable: true }));
        await vi.advanceTimersByTimeAsync(700);
      });
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyF', key: 'f', bubbles: true }));
        await vi.advanceTimersByTimeAsync(0);
      });
      await confirmTheReview();
    } finally {
      vi.useRealTimers();
    }
  }
  const legs = () =>
    [...host.querySelectorAll('[data-testid="venue-flatten-legs"] li')].map(
      (li) => `${li.getAttribute('data-leg')} ${li.getAttribute('data-symbol')}`,
    );

  it('holding F over the ETH chart, then confirming, cancels and closes ETH alone; the BTC position and order are not touched', async () => {
    signed.mockResolvedValue({ kind: 'rejected', reason: 'TEST: not sent on' });
    ethChartInUse();
    await holdF();
    expect(legs()).toEqual(['cancel ETH-PERP', 'close ETH-PERP']);
    expect(signed.mock.calls.map(([intent]) => intent)).toEqual([
      expect.objectContaining({ kind: 'place_order', symbol: 'ETH-PERP', side: 'sell', amount: '2', reduceOnly: true }),
    ]);
  });

  it('with no chart, ladder or asset panel in use, F acts on the desk’s own market alone', async () => {
    signed.mockResolvedValue({ kind: 'rejected', reason: 'TEST: not sent on' });
    mockState.positions = [mockState.positions[0]!, ethLong()];
    mockState.orders = [mockState.orders[0]!, ethOrder()];
    history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP');
    render(perps());
    await holdF();
    expect(legs()).toEqual(['cancel BTC-PERP', 'close BTC-PERP']);
    expect(
      signed.mock.calls.every(([intent]) => JSON.stringify(intent).includes('BTC-PERP') && !JSON.stringify(intent).includes('ETH-PERP')),
    ).toBe(true);
  });

  it('holding the ETH ladder’s Flatten, then confirming, cancels and closes ETH alone, as F over it does; let go early, nothing is sent (#12900)', async () => {
    signed.mockResolvedValue({ kind: 'rejected', reason: 'TEST: not sent on' });
    mockState.positions = [mockState.positions[0]!, ethLong()];
    mockState.orders = [mockState.orders[0]!, ethOrder()];
    history.replaceState(null, '', '/trade/perps?symbol=BTC-PERP');
    render(perps());
    press(host.querySelector('[data-testid="perps-panel-add"]'));
    press(host.querySelector('[data-testid="perps-gallery-depth"]'));
    const search = host.querySelector<HTMLInputElement>('[data-testid="perps-depth"] .pd-panel-search input')!;
    act(() => search.dispatchEvent(new FocusEvent('focus')));
    typeInto(search, 'eth');
    act(() => search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })));
    act(() => search.blur());
    const flatten = () => host.querySelector<HTMLButtonElement>('[data-testid="perps-depth"] [data-testid="perps-book-flatten"]')!;
    expect(flatten().getAttribute('aria-label')).toBe('Hold to review closing everything on ETH-PERP');
    vi.useFakeTimers();
    try {
      await act(async () => {
        flatten().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        await vi.advanceTimersByTimeAsync(300);
        flatten().dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
        await vi.advanceTimersByTimeAsync(700);
      });
      expect(legs()).toEqual([]);
      expect(signed).not.toHaveBeenCalled();
      await act(async () => {
        flatten().dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        await vi.advanceTimersByTimeAsync(700);
      });
      await act(async () => {
        flatten().dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
        await vi.advanceTimersByTimeAsync(0);
      });
      await confirmTheReview();
    } finally {
      vi.useRealTimers();
    }
    expect(legs()).toEqual(['cancel ETH-PERP', 'close ETH-PERP']);
    expect(signed.mock.calls.map(([intent]) => intent)).toEqual([
      expect.objectContaining({ kind: 'place_order', symbol: 'ETH-PERP', side: 'sell', amount: '2', reduceOnly: true }),
    ]);
  });

  it('the shortcuts sheet’s F line names the market it acts on', () => {
    ethChartInUse();
    key({ key: '/', code: 'Slash', ctrlKey: true });
    press(document.querySelector('[data-testid="perps-shortcuts-tab-trading"]'));
    const line = [...document.querySelectorAll('[data-testid="perps-shortcuts"] .lo-kb-label')].map((el) => el.textContent);
    expect(line).toContain('Hold to review closing everything on ETH-PERP');
  });

  it('B over the ETH chart brings the ticket up on ETH, moving the desk there, and fills a market buy there', () => {
    mockState.best = { bid: '2999', ask: '3000' };
    ethChartInUse();
    const ticketText = () => host.querySelector('[data-testid="perps-ticket"]')?.textContent ?? '';
    expect(ticketText()).not.toContain('Enter an amount.');
    key({ key: 'b', code: 'KeyB' });
    expect(panelMarket('perps-ticket')).toBe('ETH-PERP');
    expect(new URLSearchParams(location.search).get('symbol')).toBe('ETH-PERP');
    expect(fieldIn(host.querySelector('[data-testid="perps-ticket"]')!, 'Size (ETH)')).not.toBeNull();
    expect(ticketText()).toContain('Enter an amount.');
  });
});
