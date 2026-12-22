// @vitest-environment happy-dom
import { mockState, host, root, render, perps, press, tabTo, blotter } from '../testing/desk-render.test-util';
import { act } from 'react';
import { describe, expect, it } from 'vitest';
import { recordedVenueAccount } from '../../../../../shared/recorded-venue.testkit';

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
    press(host.querySelector('[data-testid="venue-book-tape-toggle"]'));
    tabTo('Positions');
    const failed = positionsPanel().textContent ?? '';
    expect(positionsPanel().querySelector('[data-testid="venue-read-problem"]')?.textContent).toContain('TEST Venue isn’t answering');
    expect(failed, 'the adapter’s raw words stay in the log (#16141)').not.toContain('TEST positions down');
    expect(failed).not.toContain('No open position');
    expect(positionsPanel().querySelector('[data-testid="perps-empty-positions"]')).toBeNull();
    expect(flatten()?.querySelector('button')?.getAttribute('aria-disabled')).toBe('true');
    expect(flatten()?.textContent).toContain('could not be read');
    expect(flatten()?.textContent).not.toContain('0 positions');
    expect(host.querySelector('[data-testid="perps-book-orders"]')?.textContent).toContain('Position didn’t load');
    expect(host.querySelector('[data-testid="perps-book-orders"]')?.textContent).not.toContain('No position');

    mockState.positionsRead = 'loading';
    act(() => root!.render(perps()));
    const slow = positionsPanel().textContent ?? '';
    expect(positionsPanel().querySelector('[data-testid="venue-positions-loading"]')?.textContent).toBe('Loading positions…');
    expect(positionsPanel().querySelectorAll('tr[data-coming]')).toHaveLength(3);
    expect(slow).not.toContain('No open position');
    expect(positionsPanel().querySelector('[data-testid="venue-read-problem"]')).toBeNull();

    mockState.positions = [];
    mockState.positionsRead = 'ok';
    act(() => root!.render(perps()));
    const empty = positionsPanel().textContent ?? '';
    expect(positionsPanel().querySelector('[data-testid="perps-empty-positions"] p')?.textContent).toBe('No open positions');
    expect(new Set([failed, slow, empty]).size).toBe(3);

    mockState.positions = recorded;
    mockState.positionsRead = 'failed-kept';
    act(() => root!.render(perps()));
    expect(positionsPanel().querySelector('tr[data-symbol="ETH-PERP"]')).not.toBeNull();
    expect(positionsPanel().querySelector('[data-testid="venue-read-problem"]')?.textContent).toContain('TEST Venue isn’t answering');
    expect(positionsPanel().querySelector('[data-testid="venue-last-said"]')?.textContent).toContain('Not current');
  });
});
