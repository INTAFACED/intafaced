// @vitest-environment happy-dom
import { host, labelOf, mockState, render, root } from './testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { recordedBestPrices, recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import PerpsScreen from './';

const ticket = () => host.querySelector<HTMLElement>('[data-testid="venue-ticket"]')!;
const button = (name: string) =>
  [...ticket().querySelectorAll<HTMLButtonElement>('button')].find((b) => labelOf(b) === name || b.textContent === name);
const box = (testId: string) => ticket().querySelector<HTMLInputElement>(`[data-testid="${testId}"]`)!;
const press = (name: string) => act(() => button(name)!.click());
const chooseType = (name: 'Limit' | 'Market') => {
  const types = ticket().querySelector<HTMLElement>('[data-testid="venue-order-types"]')!;
  act(() => types.querySelector<HTMLButtonElement>('[role="combobox"]')!.click());
  act(() => [...types.querySelectorAll<HTMLElement>('[role="option"]')].find((o) => o.textContent === name)!.click());
};
const type = (el: HTMLInputElement, value: string) =>
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

describe('/trade/perps, the ticket’s cost and margin warning at the account’s own rates', () => {
  it('on the venue’s recorded answers, the ticket shows the estimated cost at the account’s own rates, and an order past the free margin warns and turns Review off (#13008)', async () => {
    const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
    mockState.markets = venue.markets.filter((m) => ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'].includes(m.symbol));
    mockState.balances = venue.balances;
    mockState.positions = venue.positions;
    mockState.orders = venue.orders;
    mockState.owner = venue.owner;
    mockState.best = await recordedBestPrices('J-derivatives-03-hl-venue', 'ETH-PERP', { afterWrites: 5 });
    expect(Number(mockState.best.ask)).toBeGreaterThan(1600);
    const eth = mockState.markets.find((m) => m.symbol === 'ETH-PERP')!;
    expect([eth.makerFeeBps, eth.takerFeeBps]).toEqual([{ known: false }, { known: false }]);
    const cost = () => ticket().querySelector('[data-testid="perps-ticket-cost"]')!;
    const short = () => ticket().querySelector('[data-testid="venue-margin-short"]');
    const enter = (size: string) => {
      chooseType('Limit');
      type(box('perps-ticket-price'), '1600');
      type(box('perps-ticket-size'), size);
    };
    render(<PerpsScreen path="/trade/perps" search="?symbol=ETH-PERP" params={{}} />);
    enter('0.1');
    expect(cost().getAttribute('data-value')).toBeNull();
    expect(cost().textContent).toBe('At review');
    act(() => root!.unmount());
    mockState.perpetualRates = venue.perpetualRates;
    expect(venue.perpetualRates).toEqual({ makerFeeBps: { known: true, value: '1.5' }, takerFeeBps: { known: true, value: '4.5' } });
    render(<PerpsScreen path="/trade/perps" search="?symbol=ETH-PERP" params={{}} />);
    enter('0.1');
    expect(venue.positions.find((p) => p.symbol === 'ETH-PERP')?.leverageBps).toBe(50_000);
    expect(cost().getAttribute('data-value')).toBe('32.024');
    expect(cost().textContent).toBe('32.03 USDC');
    expect(short()).toBeNull();
    expect(button('Review long')!.disabled).toBe(false);
    type(box('perps-ticket-size'), '10');
    expect(cost().getAttribute('data-value')).toBe('3202.4');
    expect(short()?.getAttribute('data-short')).toBe('3154.89247');
    expect(short()?.textContent).toBe('Not enough margin for this order: it needs 3,154.90 USDC more. Add money');
    expect(button('Review long')!.disabled).toBe(true);
    press('More order options');
    const asset = [...ticket().querySelectorAll<HTMLSelectElement>('select')].find((el) => labelOf(el) === 'Margin asset')!;
    expect(venue.balances.map((b) => b.asset)).toEqual(['USDC', 'USDC-PERP']);
    expect([...asset.options].map((o) => o.value)).toEqual(['USDC']);
    act(() => root!.unmount());
    mockState.balances = [...venue.balances, { ...venue.balances[0]!, asset: 'TESTSPOT' }];
    render(<PerpsScreen path="/trade/perps" search="?symbol=ETH-PERP" params={{}} />);
    enter('10');
    press('More order options');
    const other = [...ticket().querySelectorAll<HTMLSelectElement>('select')].find((el) => labelOf(el) === 'Margin asset')!;
    expect([...other.options].map((o) => o.value)).toEqual(['USDC', 'TESTSPOT']);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(other, 'TESTSPOT');
      other.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(other.value).toBe('TESTSPOT');
    expect(short()).toBeNull();
    expect(button('Review long')!.disabled).toBe(false);
    await act(async () => button('Review long')!.click());
    expect(ticket().querySelector('[role="alert"]')?.textContent).toBe(
      'Margin on ETH-PERP is posted in USDC; TESTSPOT cannot be used as its margin. Nothing was sent.',
    );
    expect(ticket().querySelector('[role="dialog"]')).toBeNull();
  });
});
