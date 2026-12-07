import { describe, expect, it } from 'vitest';
import type { ActivityItem } from './deps';
import { recentRecipients } from './recent-model';

const row = (id: string, patch: Partial<ActivityItem> = {}): ActivityItem => ({
  id,
  kind: 'transfer_out',
  direction: 'out',
  asset: 'USDT',
  amount: '12.5',
  postedAt: '2026-10-17T08:00:00.000Z',
  txId: `tx-${id}`,
  counterparty: { handle: 'maya_test' },
  spaceName: null,
  ...patch,
});

describe('recent recipients', () => {
  it('never invents a recipient from money received', () => {
    expect(recentRecipients([row('d', { kind: 'transfer_in', direction: 'in' })], [])).toEqual([]);
  });
});
