// @vitest-environment happy-dom
import { mockState, deskState, host, root, render, today, perps } from '../testing/desk-render.test-util';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { savePreferences } from '../../../../shared/preferences';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import { recordedVenueAccount } from '../../../../features/trade/venue/recorded-venue.testkit';

describe('/trade/perps, its settings on the desk', () => {
  const cell = (name: string) =>
    host.querySelector(`[data-testid="venue-blotter"] [data-symbol="BTC-PERP"] [data-cell="${name}"]`)?.textContent;

  // The desk chooses from its Order type list; today's desk keeps a button per type.
  const limit = () => {
    const types = host.querySelector('[data-testid="venue-ticket"] [data-testid="venue-order-types"]')!;
    const list = types.querySelector<HTMLButtonElement>('[role="combobox"]');
    if (!list) return act(() => [...types.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Limit')!.click());
    act(() => list.click());
    act(() => [...types.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === 'Limit')!.click());
  };

  it('privacy mode masks the positions’ profit or loss and margin on this desk, and nothing on today’s futures desk', () => {
    render(perps());
    expect(cell('unrealised')).not.toBe(HIDDEN_MASK);
    expect(cell('margin')).not.toBe(HIDDEN_MASK);
    act(() => savePreferences({ hideBalances: true }));
    expect(cell('unrealised')).toBe(HIDDEN_MASK);
    expect(cell('margin')).toBe(HIDDEN_MASK);
    // With the mark public, the size and the entry would give the profit or loss back, and liquidation the entry.
    expect(cell('size')).toBe(HIDDEN_MASK);
    expect(cell('entry')).toBe(HIDDEN_MASK);
    expect(cell('liquidation')).toBe(HIDDEN_MASK);
    expect(cell('mark')).toBe('60000');
    act(() => root!.unmount());
    render(today());
    expect(cell('unrealised')).not.toBe(HIDDEN_MASK);
  });

  // The Order column's venue balances and the ladder's account day P&L are balances and profit or loss too.
  it('privacy mode masks the venue balances and the account’s day and open P&L on this desk, and nothing on today’s desk', async () => {
    // The venue's own answer: J-derivatives-03's account holds 50 spot USDC before its first order.
    mockState.balances = (await recordedVenueAccount('frozen-2026-12-04-J-derivatives-03', { afterWrites: 2 })).balances;
    render(perps());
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
    // Not a balance: the asset stays named.
    expect(host.querySelector('[data-testid="venue-balances"] [data-asset="USDC"]')?.textContent).toContain('USDC');
    act(() => root!.unmount());
    render(today());
    expect(host.querySelector('[data-testid="venue-balances"] [data-asset="USDC"] [data-cell="free"]')?.textContent).toBe('50');
  });

  it('a limit order takes the account’s perpetual time in force when the market offers it, and says so; today’s desk is unchanged', () => {
    deskState.value = { orders: { perpetual: { timeInForce: 'IOC' } } };
    render(perps());
    limit();
    const tif = host.querySelector('[data-testid="venue-ticket-tif"]');
    expect(tif?.getAttribute('data-value')).toBe('IOC');
    expect(tif?.querySelector('select')?.value).toBe('IOC');
    act(() => root!.unmount());
    // Post only is not offered on this market (GTC, IOC): the market's own first stands.
    deskState.value = { orders: { perpetual: { timeInForce: 'ALO' } } };
    render(perps());
    limit();
    expect(host.querySelector('[data-testid="venue-ticket-tif"]')?.getAttribute('data-value')).toBe('GTC');
    act(() => root!.unmount());
    render(today());
    limit();
    expect(host.querySelector('[data-testid="venue-ticket-tif"]')).toBeNull();
  });

  // The ticket's time-in-force row is a choice for this order, of only what the venue offers; the default stays.
  it('a limit order’s time in force is chosen in the ticket, from only what the market offers, without changing the default', () => {
    deskState.value = { orders: { perpetual: { timeInForce: 'GTC' } } };
    render(perps());
    limit();
    const row = () => host.querySelector('[data-testid="venue-ticket-tif"]');
    const box = () => row()!.querySelector('select')!;
    expect(box().getAttribute('aria-label')).toBe('Time in force');
    expect([...box().options].map((o) => [o.value, o.textContent])).toEqual([
      ['GTC', 'Good til cancelled'],
      ['IOC', 'Immediate or cancel'],
    ]);
    act(() => {
      box().value = 'IOC';
      box().dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(row()?.getAttribute('data-value')).toBe('IOC');
    expect(box().value).toBe('IOC');
    expect(row()?.textContent).toContain('For this order only. Your default is set in the desk’s settings, under Orders.');
    // The account default is not touched: the choice is this order's alone.
    expect(deskState.changes).toEqual([]);
  });

  it('accessible colours mark the desk root, where the loss colour is re-valued', () => {
    render(perps());
    expect(host.querySelector('.pd')?.getAttribute('data-accessible-colours')).toBeNull();
    act(() => savePreferences({ accessibleColours: true }));
    expect(host.querySelector('.pd')?.getAttribute('data-accessible-colours')).toBe('on');
    const css = readFileSync(join(process.cwd(), 'src/screens/trade/perps/desk-settings.css'), 'utf8');
    expect(css).toMatch(/\.pd\[data-accessible-colours='on'\] \{[^}]*--lit-down: var\(--lit-link-2\);/);
  });
});
