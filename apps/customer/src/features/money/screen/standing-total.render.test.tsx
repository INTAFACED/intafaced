import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { StandingTotal } from './StandingTotal';
import { standing } from './standing';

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

describe('Where you stand: a test-stack part names its adapter, with no visible TEST tag (J-home-ia-11 #3)', () => {
  it('each test-stack part names the adapter it is read from and shows no TEST tag; a part that is not test-stack names none', () => {
    const read = { state: 'read' as const, asOf: FRESH, rows: [{ asset: 'USDC', amount: '5' }] };
    const html = draw([
      { id: 'wallet', label: 'Local test chain', read, test: true },
      { id: 'venue', label: 'TEST venue simulator', read, test: true },
      { id: 'partner', label: 'Real partner bank', read },
    ]);
    const part = (id: string) => html.match(new RegExp(`<li[^>]*data-part="${id}"[^]*?</li>`))?.[0] ?? '';
    expect(part('wallet')).toMatch(/data-testid="standing-part-adapter">from Local test chain</);
    expect(part('venue')).toMatch(/data-testid="standing-part-adapter">from TEST venue simulator</);
    expect(part('partner')).not.toContain('standing-part-adapter');
    // Zero visible TEST tags (Nino 14 Dec 2026, project-state#4936): no tag on any part or on the total, and no text that is
    // TEST alone; the test-stack money mode stays in the figure's data.
    expect(html).not.toContain('standing-part-test');
    expect(html).not.toContain('standing-test');
    expect(html).not.toContain('lt-test');
    expect(html).not.toMatch(/>TEST</);
    expect(html).toMatch(/data-testid="standing-figure"[^>]*data-money-mode="test"/);
  });
});
