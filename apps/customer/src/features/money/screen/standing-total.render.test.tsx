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

const draw = (parts: Parameters<typeof standing>[0], hidden = false) =>
  renderToString(
    <StandingTotal standing={standing(parts, PRICES, 'USD')} pricesFailed={false} displayCurrency="USD" hidden={hidden} testId="t" />,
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
    expect(part('wallet')).not.toContain('standing-part-test');
    expect(part('wallet')).toMatch(/data-testid="standing-part-adapter">from Local test chain</);
    expect(part('venue')).not.toContain('standing-part-test');
    expect(part('venue')).toMatch(/data-testid="standing-part-adapter">from TEST venue simulator</);
    expect(part('partner')).not.toContain('standing-part-test');
    expect(part('partner')).not.toContain('standing-part-adapter');
  });
});

// Catches: hidden totals and per-account values surviving in attributes or screen reader text.
it('leaves no recoverable amount in a masked standing figure', () => {
  const read = { state: 'read' as const, asOf: FRESH, rows: [{ asset: 'USDC', amount: '8246.23' }] };
  const wallet = { id: 'wallet' as const, label: 'Wallet', read };
  expect(draw([wallet])).toContain('data-total-usd="8246.23"');
  expect(draw([wallet], true)).not.toMatch(/8,?246\.23|data-(total|value)-usd/);
});

// Catches: the masked breakdown distinguishing empty and unpriced accounts from funded ones.
it('keeps the price source but hides empty and unvalued holdings in the breakdown', () => {
  const read = { state: 'read' as const, asOf: FRESH };
  const parts = [
    { id: 'wallet' as const, label: 'Wallet', read: { ...read, rows: [{ asset: 'DUST', amount: '1' }] } },
    { id: 'partner' as const, label: 'Partner', read: { ...read, rows: [] } },
  ];
  const shown = draw(parts);
  expect(shown).toContain('Holds nothing');
  expect(shown).toContain('DUST');
  expect(shown).toContain('No total');
  const masked = draw(parts, true);
  expect(masked).toContain('TEST prices');
  expect(masked).not.toMatch(/Holds nothing|DUST|No total|Not valued|standing-unpriced|standing-part-amounts/i);
});
