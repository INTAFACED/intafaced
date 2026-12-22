// @vitest-environment happy-dom
import { mockState, deskState, host, root, render, perps, press } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { savePreferences } from '../../../../../shared/preferences';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import { recordedVenueAccount } from '../../../../../shared/recorded-venue.testkit';

describe('/trade/perps, its settings on the desk', () => {
  const cell = (name: string) =>
    host.querySelector(`[data-testid="venue-blotter"] [data-symbol="BTC-PERP"] [data-cell="${name}"]`)?.textContent;

  const limit = () => {
    const types = host.querySelector('[data-testid="venue-ticket"] [data-testid="venue-order-types"]')!;
    act(() => types.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
    act(() => [...types.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === 'Limit')!.click());
  };

  it('privacy mode masks the positions’ profit or loss and margin on this desk', () => {
    render(perps());
    expect(cell('unrealised')).not.toBe(HIDDEN_MASK);
    expect(cell('margin')).not.toBe(HIDDEN_MASK);
    act(() => savePreferences({ hideBalances: true }));
    expect(cell('unrealised')).toBe(HIDDEN_MASK);
    expect(cell('margin')).toBe(HIDDEN_MASK);
    expect(cell('size')).toBe(HIDDEN_MASK);
    expect(cell('entry')).toBe(HIDDEN_MASK);
    expect(cell('liquidation')).toBe(HIDDEN_MASK);
    expect(host.querySelector('[data-testid="venue-positions"] td[data-cell="entry"] [title]')).toBeNull();
    expect(host.querySelector('[data-testid="venue-positions"] td[data-cell="liquidation"] [title]')).toBeNull();
    expect(cell('mark')).toBe('60,000.0');
  });

  it('privacy mode masks the venue balances and the account’s day and open P&L on this desk', async () => {
    mockState.balances = (await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 2 })).balances;
    render(perps());
    press(host.querySelector('[data-testid="venue-book-tape-toggle"]'));
    const balance = (name: string) =>
      host.querySelector(`[data-testid="venue-balances"] [data-asset="USDC"] [data-cell="${name}"]`)?.textContent;
    const day = () => host.querySelector('[data-testid="perps-book-day-pnl"]')?.textContent;
    const open = () => host.querySelector('[data-testid="perps-book-open-pnl"]')?.textContent;
    expect(balance('free')).toBe('50');
    expect(balance('total')).toBe('50');
    expect(day()).toBe('+12.50 USDC');
    expect(open()).toBe('+500.00 USDC');
    act(() => savePreferences({ hideBalances: true }));
    expect(balance('free')).toBe(HIDDEN_MASK);
    expect(balance('used')).toBe(HIDDEN_MASK);
    expect(balance('total')).toBe(HIDDEN_MASK);
    expect(day()).toBe(HIDDEN_MASK);
    expect(open()).toBe(HIDDEN_MASK);
    expect(host.querySelector('[data-testid="venue-balances"] [data-asset="USDC"]')?.textContent).toContain('USDC');
  });

  it('a limit order takes the account’s perpetual time in force when the market offers it, and says so', () => {
    deskState.value = { orders: { perpetual: { timeInForce: 'IOC' } } };
    render(perps());
    limit();
    const tif = host.querySelector('[data-testid="venue-ticket-tif"]');
    expect(tif?.getAttribute('data-value')).toBe('IOC');
    expect(tif?.querySelector('select')?.value).toBe('IOC');
    act(() => root!.unmount());
    deskState.value = { orders: { perpetual: { timeInForce: 'ALO' } } };
    render(perps());
    limit();
    expect(host.querySelector('[data-testid="venue-ticket-tif"]')?.getAttribute('data-value')).toBe('GTC');
  });

  it('a limit order’s time in force is chosen in the ticket, from only what the market offers, without changing the default', () => {
    deskState.value = { orders: { perpetual: { timeInForce: 'GTC' } } };
    render(perps());
    limit();
    const row = () => host.querySelector('[data-testid="venue-ticket-tif"]');
    const box = () => row()!.querySelector('select')!;
    expect(box().getAttribute('aria-label')).toBe('Time in force');
    expect([...box().options].map((o) => [o.value, o.textContent])).toEqual([
      ['GTC', 'Good till cancelled'],
      ['IOC', 'Immediate or cancel'],
    ]);
    act(() => {
      box().value = 'IOC';
      box().dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(row()?.getAttribute('data-value')).toBe('IOC');
    expect(box().value).toBe('IOC');
    expect(row()?.textContent).toContain('For this order only. Your default is set in the desk’s settings, under Orders.');
    expect(deskState.changes).toEqual([]);
  });
});
