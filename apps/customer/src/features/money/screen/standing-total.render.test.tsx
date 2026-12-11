import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { StandingTotal } from './StandingTotal';
import { standing } from './standing';

// TEST figures and times. The clock is pinned so fresh and stale never change.
const NOW = Date.UTC(2026, 9, 21, 12, 0, 0);
const FRESH = new Date(NOW - 5_000).toISOString();
const PRICES = {
  published: true,
  source: 'TEST prices',
  asOf: FRESH,
  test: true,
  prices: [{ asset: 'USDC', usd: '1' }],
} as never;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

const draw = (parts: Parameters<typeof standing>[0]) =>
  renderToString(
    <StandingTotal standing={standing(parts, PRICES, 'USD')} pricesFailed={false} displayCurrency="USD" hidden={false} testId="t" />,
  );

describe('Where you stand: a TEST part names its TEST adapter (J-home-ia-11 #3)', () => {
  it('each TEST part is labelled TEST and names the adapter it is read from; a part that is not TEST names none', () => {
    const read = { state: 'read' as const, asOf: FRESH, rows: [{ asset: 'USDC', amount: '5' }] };
    const html = draw([
      { id: 'wallet', label: 'Local test chain', read, test: true },
      { id: 'venue', label: 'TEST venue simulator', read, test: true },
      { id: 'partner', label: 'Real partner bank', read },
    ]);
    const part = (id: string) => html.match(new RegExp(`<li[^>]*data-part="${id}"[^]*?</li>`))?.[0] ?? '';
    expect(part('wallet')).toMatch(/data-testid="standing-part-test">TEST</);
    expect(part('wallet')).toMatch(/data-testid="standing-part-adapter">from the TEST adapter Local test chain</);
    expect(part('venue')).toMatch(/data-testid="standing-part-test">TEST</);
    expect(part('venue')).toMatch(/data-testid="standing-part-adapter">from the TEST adapter TEST venue simulator</);
    expect(part('partner')).not.toContain('standing-part-test');
    expect(part('partner')).not.toContain('standing-part-adapter');
  });
});
