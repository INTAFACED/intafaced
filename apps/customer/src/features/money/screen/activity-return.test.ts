import { describe, expect, it, vi } from 'vitest';
import { NO_FILTERS } from './activity-filter';
import { previousActivity, rememberActivity } from './activity-return';

describe('returning to a desktop transaction', () => {
  // Catches: Back lands on the newest trade, restores a search in another account or leaves private information in history.
  it('binds a visit to its navigation entry, account and client and saves only an opaque reference', () => {
    const client = {};
    const visit = {
      entry: 'older fill',
      href: '/coin/BTC',
      filters: { ...NO_FILTERS, q: 'private search', address: 'private address' },
      byTax: true,
      limit: 100,
    };
    let state: unknown = { keep: true };
    vi.stubGlobal('history', {
      get state() {
        return state;
      },
      replaceState: (next: unknown) => {
        state = next;
      },
    });
    try {
      rememberActivity(client, 'wallet', visit);
      expect(state).toEqual({ keep: true, activityReturn: expect.any(String) });
      expect(JSON.stringify(state)).not.toMatch(/fill|BTC|private|wallet/);
      expect(previousActivity(client, 'wallet')).toEqual(visit);
      expect(previousActivity(client, 'other wallet')).toBeNull();
      expect(previousActivity({}, 'wallet')).toBeNull();
      state = null;
      expect(previousActivity(client, 'wallet')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
