import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Entry } from './select';

// Server rendering has no browser store, session or price reads.
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('./deps', async (original) => {
  const real = await original<typeof import('./deps')>();
  return { ...real, useSparklines: () => ({ status: 'empty' }), useVenueDays: () => ({ status: 'empty' }) };
});

import { MarketsList } from './MarketsList';

const entry = (base: string, orderable: boolean): Entry => ({
  market: {
    symbol: `${base}-USDC`,
    base,
    quote: 'USDC',
    orderable,
    tickSize: '0.0001',
    lotSize: '0.01',
    minAmount: null,
    listedAt: null,
  },
  ticker: undefined,
});

const list = (entries: Entry[]) =>
  renderToStaticMarkup(
    <MarketsList
      entries={entries}
      mode="simple"
      density="comfortable"
      sort={null}
      onSortChange={() => {}}
      favorite={() => ({ signInHref: '/login' })}
      signedIn={false}
      loading={false}
      empty="No markets"
      label="Markets"
    />,
  );

// A page whose markets are all open carries no paused note: a reader (and a screen reader) takes it to be about them.
describe('the paused note on the markets list', () => {
  it('is not on the page when no listed market is paused', () => {
    const html = list([entry('PURR', true)]);
    expect(html).toContain('data-symbol="PURR-USDC"');
    expect(html).not.toContain('Orders are paused on this market');
  });

  it('describes the button of a paused market', () => {
    const html = list([entry('PURR', true), entry('HYPE', false)]);
    const id = /aria-describedby="([^"]+)"/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`<span id="${id}" class="lt-sr">Orders are paused on this market</span>`);
  });
});
