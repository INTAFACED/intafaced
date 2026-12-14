// @vitest-environment happy-dom
import { host, mockState, render } from './testing/desk-render.test-util';
import { describe, expect, it, vi } from 'vitest';
import type { VenueUp } from '../../venue-api';
import PerpsScreen from './';

const seen = (el: Element) =>
  [
    el.textContent ?? '',
    ...[...el.querySelectorAll('[title], [aria-label]')].flatMap((e) => [
      e.getAttribute('title') ?? '',
      e.getAttribute('aria-label') ?? '',
    ]),
  ].join(' ');

describe('/trade/futures on a test venue shows no visible "TEST" (#15928, project-state decision PR #4936)', () => {
  it('the ticket and the desk around it carry no TEST mark, while the venue record keeps test: true', () => {
    const status: VenueUp = {
      ...(mockState.mode as { status: VenueUp }).status,
      venue: { id: 'test-venue', displayName: 'Venue simulator', proofLevel: 'simulator' },
      test: true,
    };
    mockState.mode = { mode: 'on', status, reload: vi.fn() };
    render(<PerpsScreen path="/trade/perps" search="?symbol=BTC-PERP" params={{}} />);
    const ticket = host.querySelector('[data-testid="venue-ticket"]')!;
    expect(ticket).not.toBeNull();
    expect(seen(ticket)).not.toMatch(/\btest\b/i);
    expect(host.querySelectorAll('[data-testid="venue-test"]')).toHaveLength(0);
    expect(status.test).toBe(true);
  });
});
