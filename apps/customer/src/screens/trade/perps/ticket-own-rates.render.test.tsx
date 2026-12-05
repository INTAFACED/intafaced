// @vitest-environment happy-dom
// The perp ticket on the venue's recorded answers, played through the real adapter: a tier venue lists its markets with no
// account, so its rates are not known from the listing; the ticket's estimated cost and its margin warning take the
// account's own rates, as the venue's `userFees` answered for its address.
// The desk's mocks are declared in the util, so it is imported before anything it mocks.
import { host, labelOf, mockState, render, root } from './testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { recordedBestPrices, recordedVenueAccount } from '../../../shared/recorded-venue.testkit';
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
  // The venue lists its markets with no account, so a tier venue's listing names no rate; the ticket's cost and its
  // margin warning take the account's own rates, from the venue's recorded `userFees` answer for its address.
  it('on the venue’s recorded answers, the ticket shows the estimated cost at the account’s own rates, and an order past the free margin warns and turns Review off (#13008)', async () => {
    const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
    mockState.markets = venue.markets.filter((m) => ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'].includes(m.symbol));
    mockState.balances = venue.balances;
    mockState.positions = venue.positions;
    mockState.orders = venue.orders;
    mockState.owner = venue.owner;
    // The book's top as the venue answered it at that moment: a buy at 1,600 under the ask rests, so it pays the maker rate.
    mockState.best = await recordedBestPrices('J-derivatives-03-hl-venue', 'ETH-PERP', { afterWrites: 5 });
    expect(Number(mockState.best.ask)).toBeGreaterThan(1600);
    const eth = mockState.markets.find((m) => m.symbol === 'ETH-PERP')!;
    // The listing alone names no rate: the fault the issue showed.
    expect([eth.makerFeeBps, eth.takerFeeBps]).toEqual([{ known: false }, { known: false }]);
    const cost = () => ticket().querySelector('[data-testid="perps-ticket-cost"]')!;
    const short = () => ticket().querySelector('[data-testid="venue-margin-short"]');
    const enter = (size: string) => {
      chooseType('Limit');
      type(box('perps-ticket-price'), '1600');
      type(box('perps-ticket-size'), size);
    };
    // Before the account's rates are read, the cost waits for the review and nothing is held.
    render(<PerpsScreen path="/trade/perps" search="?symbol=ETH-PERP" params={{}} />);
    enter('0.1');
    expect(cost().getAttribute('data-value')).toBeNull();
    expect(cost().textContent).toBe('At review');
    act(() => root!.unmount());
    // With the account's own rates (1.5 bps as maker, 4.5 as taker), the cost is known.
    mockState.perpetualRates = venue.perpetualRates;
    expect(venue.perpetualRates).toEqual({ makerFeeBps: { known: true, value: '1.5' }, takerFeeBps: { known: true, value: '4.5' } });
    render(<PerpsScreen path="/trade/perps" search="?symbol=ETH-PERP" params={{}} />);
    enter('0.1');
    // The held ETH long is at 5x: 0.1 at 1,600 is 160, so 32 of margin, plus a resting buy's maker fee at 1.5 bps, 0.024.
    expect(venue.positions.find((p) => p.symbol === 'ETH-PERP')?.leverageBps).toBe(50_000);
    expect(cost().getAttribute('data-value')).toBe('32.024');
    expect(cost().textContent).toBe('32.03 USDC');
    expect(short()).toBeNull();
    expect(button('Review long')!.disabled).toBe(false);
    // 10 at 1,600 costs 3,200 of margin plus 2.4 of fee, 3,202.4: 3,154.89247 more than the 47.50753 free.
    type(box('perps-ticket-size'), '10');
    expect(cost().getAttribute('data-value')).toBe('3202.4');
    expect(short()?.getAttribute('data-short')).toBe('3154.89247');
    expect(short()?.textContent).toBe('Not enough margin for this order: it needs 3,154.90 USDC more. Add money');
    expect(button('Review long')!.disabled).toBe(true);
    // The recorded account holds spot USDC and the perp account's USDC, USDC-PERP: the perp account is the money USDC
    // margins draws on, so the ticket offers it once, as USDC, never a second time under its own name (#13148).
    press('More order options');
    const asset = [...ticket().querySelectorAll<HTMLSelectElement>('select')].find((el) => labelOf(el) === 'Margin asset')!;
    expect(venue.balances.map((b) => b.asset)).toEqual(['USDC', 'USDC-PERP']);
    expect([...asset.options].map((o) => o.value)).toEqual(['USDC']);
    act(() => root!.unmount());
    // A margin asset other than the settle asset, a TEST spot token the account also holds, is never weighed against the
    // cost, which is in the settle asset: Review stays on and refuses it, naming both assets, and nothing is sent.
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
