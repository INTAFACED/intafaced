// @vitest-environment happy-dom
import { mockState, root, render, perps } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import PerpsScreen from '../';
import { recordedVenueAccount } from '../../../../shared/recorded-venue.testkit';
import { ticket, button, box, press, types, chooseType, type } from '../testing/ticket.test-util';

describe('/trade/perps, the ticket’s steppers, bid and ask, estimate block and Clear key', () => {
  it('opens on Limit with the best price it meets filled: the ask to buy, the bid to sell; the size stays blank; a typed price stays (#12898)', () => {
    mockState.best = { bid: '59999.9', ask: '60000.1' };
    render(perps());
    expect(types().dataset.value).toBe('limit');
    expect(types().querySelector('[role="combobox"]')!.textContent).toBe('Limit');
    expect(box('perps-ticket-price').value).toBe('60000.1');
    expect(box('perps-ticket-size').value).toBe('');
    press('Short');
    expect(box('perps-ticket-price').value).toBe('59999.9');
    type(box('perps-ticket-price'), '59000');
    press('Long');
    expect(box('perps-ticket-price').value).toBe('59000');
    act(() => root!.unmount());
    // No best price read yet: the price waits blank, never guessed.
    mockState.best = null;
    render(perps());
    expect(box('perps-ticket-price').value).toBe('');
  });

  // The venue's own answers, played through the real adapter: J-derivatives-03's funded account after its fifth action,
  // holding an ETH long and its two exits, with spot USDC beside the perp account.
  it('on the venue’s recorded answers, a funded account reads the perp account’s free margin, not spot USDC, and Review is on (#12936)', async () => {
    const venue = await recordedVenueAccount('J-derivatives-03-hl-venue', { afterWrites: 5 });
    mockState.markets = venue.markets.filter((m) => ['BTC-PERP', 'ETH-PERP', 'SOL-PERP'].includes(m.symbol));
    mockState.balances = venue.balances;
    mockState.positions = venue.positions;
    mockState.orders = venue.orders;
    mockState.owner = venue.owner;
    const eth = mockState.markets.find((m) => m.symbol === 'ETH-PERP')!;
    // As the venue reported them: 50 spot USDC, and the perp account's 47.50753 free beside the long's margin.
    expect(eth.marginBalance).toBe('USDC-PERP');
    expect(venue.balances.map((b) => [b.asset, b.free])).toEqual([
      ['USDC', '50'],
      ['USDC-PERP', '47.50753'],
    ]);
    render(<PerpsScreen path="/trade/perps" search="?symbol=ETH-PERP" params={{}} />);
    chooseType('Limit');
    const available = ticket().querySelector('[data-testid="perps-ticket-available"]')!;
    expect(available.getAttribute('data-value')).toBe('47.50753');
    expect(available.textContent).toBe('Margin available 47.50753 USDC');
    type(box('perps-ticket-price'), '1600');
    type(box('perps-ticket-size'), '0.1');
    expect(ticket().querySelector('[data-testid="venue-margin-short"]')).toBeNull();
    expect(button('Review long')!.disabled).toBe(false);
  });

  it('a size or price off the lot or tick step typed in a stepper box is still refused at Review, naming the step; nothing is asked of the venue', async () => {
    render(perps());
    chooseType('Limit');
    type(box('perps-ticket-size'), '0.015');
    type(box('perps-ticket-price'), '60000');
    await act(async () => button('Review long')!.click());
    const refusal = () => ticket().querySelector('[role="alert"]')?.textContent;
    expect(refusal()).toBe('Amount must be a multiple of 0.01.');
    type(box('perps-ticket-size'), '0.01');
    type(box('perps-ticket-price'), '60000.05');
    await act(async () => button('Review long')!.click());
    expect(refusal()).toBe('Price must be a multiple of 0.1.');
    expect(ticket().querySelector('[role="dialog"]')).toBeNull();
  });
});
