import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { DerivedTotalNote } from './total-note';
import { fromDerived } from './portfolio-source';
import { valuePortfolio } from '../../../data/derive';

const derived = fromDerived(
  valuePortfolio({ balances: { USDT: { free: '100', used: '0', total: '100' } }, markets: [], tickers: {}, nowMs: 1 }),
);

describe('total built on this device says named spaces are missing', () => {
  it('shows the line for a derived view, even for a cash-only account with no change line', () => {
    const html = renderToString(<DerivedTotalNote source={derived.source} className="home-note" />);
    expect(html).toContain('Named spaces aren’t included right now, so this total may be lower than your full balance.');
  });
});
