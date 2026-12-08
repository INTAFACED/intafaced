// @vitest-environment happy-dom
// The calculator shows a worked-out liquidation price at the market's own digits, and the return on margin at two decimals.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { VenueMarket } from '../../../features/trade/venue-api';
import { recordedVenueAccount } from '../../../shared/recorded-venue.testkit';
import { VenueCalculator } from './VenueCalculator';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let ETH: VenueMarket;
beforeAll(async () => {
  const { markets } = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
  ETH = {
    ...markets.find((m) => m.symbol === 'ETH-PERP')!,
    marginTiers: { known: false },
    maintenanceMarginRate: { known: true, value: '0' },
  };
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Calculator', () => {
  const calculate = async (fields: Record<string, string>) => {
    await act(async () => root.render(<VenueCalculator market={ETH} venueName="TEST venue" builderFeeBps={null} test />));
    for (const [label, value] of Object.entries(fields)) {
      const input = [...host.querySelectorAll('label')].find((l) => l.textContent?.startsWith(label))!.control as HTMLInputElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    const rows = [...host.querySelectorAll('[data-slot="key-value-row"]')];
    return (label: string) => rows.find((r) => r.querySelector('dt')?.textContent === label)?.querySelector('dd')?.textContent;
  };

  it("shows the liquidation price at the market's digits", async () => {
    // 3899.5 at 17x is a long fraction: 3670.117647058823529411.
    const value = await calculate({ Size: '0.1', 'Entry price': '3899.5', Leverage: '17' });
    expect(value('Liquidation price')).toBe('3,670.12 USDC');
  });

  it('shows the return on margin at two decimals', async () => {
    // 40 on a margin of 156: 25.641025641025641025%.
    const value = await calculate({ Size: '0.1', 'Entry price': '1560', 'Exit price': '1600', Leverage: '10' });
    expect(value('Return on margin')).toBe('25.64%');
  });

  it('waits for the venue’s rates before Calculate, and a rate read after Calculate is shown, never "not published"', async () => {
    const unread: VenueMarket = { ...ETH, takerFeeBps: { known: false } };
    const draw = (market: VenueMarket, reading: boolean) =>
      act(async () => root.render(<VenueCalculator market={market} venueName="TEST venue" builderFeeBps={null} reading={reading} test />));
    await draw(unread, true);
    for (const [label, value] of Object.entries({ Size: '1', 'Entry price': '1000', 'Exit price': '1100', Leverage: '5' })) {
      const input = [...host.querySelectorAll('label')].find((l) => l.textContent?.startsWith(label))!.control as HTMLInputElement;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }
    const calculateButton = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Calculate')!;
    expect(calculateButton.disabled).toBe(true);
    await draw(unread, false);
    await act(async () => host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await draw({ ...ETH, takerFeeBps: { known: true, value: '10' } }, false);
    const fees = [...host.querySelectorAll('[data-slot="key-value-row"]')]
      .find((r) => r.querySelector('dt')?.textContent === 'Estimated fees (open and close)')
      ?.querySelector('dd')?.textContent;
    // (1000 + 1100) * 10 / 10000 = 2.1
    expect(fees).toBe('2.1 USDC');
  });
});
