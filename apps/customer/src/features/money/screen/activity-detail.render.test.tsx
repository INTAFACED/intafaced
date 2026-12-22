import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { savePreferences } from '../../../shared/preferences';
import { TestSessionProvider } from '../../session';

const feed = {
  items: [] as unknown[],
  hasMore: true,
  loadingMore: false,
  moreFailed: false,
  loadMore: () => undefined,
};

vi.mock('../../../data/activity', async (original) => {
  const real = await original<typeof import('../../../data/activity')>();
  return { ...real, useActivity: () => ({ status: 'ready' as const, data: feed }) };
});

const { default: ActivityDetail } = await import('./ActivityDetail');

describe('a transaction page whose next history page fails', () => {
  it('ends the search with an error and Try again, not an endless busy state', () => {
    feed.moreFailed = true;
    const html = renderToString(
      <TestSessionProvider value={{ userId: 'u-1' }}>
        <ActivityDetail rawId="not-on-first-page" />
      </TestSessionProvider>,
    );
    expect(html).not.toContain('aria-busy="true"');
    expect(html).toContain('Couldn’t load this transaction.');
    expect(html).toContain('Try again');
  });

  it('keeps looking while the next page is still loading', () => {
    feed.moreFailed = false;
    feed.loadingMore = true;
    const html = renderToString(
      <TestSessionProvider value={{ userId: 'u-1' }}>
        <ActivityDetail rawId="not-on-first-page" />
      </TestSessionProvider>,
    );
    expect(html).toContain('aria-busy="true"');
    expect(html).not.toContain('Try again');
  });
});

// Catches: a ledger receipt must keep its exact order when the active venue wallet has no orders.
it('opens the original spot order from a grouped trade receipt without a venue wallet', () => {
  const orderId = '64ff275a-dbe8-45e4-98f5-4bf176f19d9a';
  const leg = { kind: 'trade', orderId, postedAt: '2026-10-14T00:00:00Z', txId: 'tx', counterparty: null, spaceName: null };
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-10-15T00:00:00Z'));
  feed.items = [
    { ...leg, id: 'debit', direction: 'out', asset: 'USDC', amount: '421' },
    { ...leg, id: 'credit', direction: 'in', asset: 'BTC', amount: '0.01' },
  ];
  try {
    const render = () =>
      renderToString(
        <TestSessionProvider value={{ userId: 'u-1' }}>
          <ActivityDetail rawId="debit" />
        </TestSessionProvider>,
      );
    const html = render();
    expect(html).toContain('app-gain');
    savePreferences({ hideBalances: true });
    const masked = render();
    expect(masked).not.toContain('app-gain');
    expect(masked).not.toContain('0.01 BTC');
    expect(masked).not.toContain('421 USDC');
    expect(html).toContain(`href="/trade/orders/${orderId}"`);
    expect(html).not.toContain('?tab=orders');
  } finally {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-10-15T00:00:00Z'));
    savePreferences({ hideBalances: false });
    feed.items = [];
  }
});
