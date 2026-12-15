import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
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
