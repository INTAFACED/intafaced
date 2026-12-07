import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { actorName } from '../account/actors';
import type { ActivityItem } from '../account/schemas';
import { list, noop, plain } from '../account/testing';
import type { ListFilters } from '../../ui/FilterRow';
import { ActivityView } from './Activity';

const item = (patch: Partial<ActivityItem>): ActivityItem => ({
  id: 'a1',
  occurredAt: '2026-10-16T10:00:00.000Z',
  actorId: 'TEST-user',
  action: 'role_changed',
  objectType: 'team',
  objectId: 'TEST-user-finance',
  detail: {},
  ...patch,
});
const filters: ListFilters = {
  search: '',
  setSearch: noop,
  status: '',
  setStatus: noop,
  date: '',
  setDate: noop,
  from: '',
  setFrom: noop,
  to: '',
  setTo: noop,
  asset: '',
  setAsset: noop,
};
const rows = [
  item({}),
  item({
    id: 'a2',
    actorId: 'TEST-finance',
    action: 'captured',
    objectType: 'payment',
    objectId: 'pay-1',
    detail: { amount: '120.50', asset: 'USDT' },
  }),
  item({ id: 'a3', actorId: 'intafaced', action: 'approved', objectType: 'kyb', objectId: 'k1', detail: { toStatus: 'approved' } }),
  item({
    id: 'a4',
    actorId: 'founder:7',
    action: 'payout_pending',
    objectType: 'approval',
    objectId: 'ap1',
    detail: { status: 'pending', destinationKind: 'bank', destinationMasked: '••••1234' },
  }),
];
const base = {
  filters,
  type: '',
  setType: noop,
  actor: '',
  setActor: noop,
  names: new Map([['TEST-finance', 'Accounts']]),
  me: 'TEST-user',
  state: list(rows),
  loadMore: noop,
  reload: noop,
};
const html = (extra: Partial<Parameters<typeof ActivityView>[0]> = {}) => renderToString(<ActivityView {...base} {...extra} />);

describe('activity', () => {
  it('shows names for people, "You" for yourself and "INTAFACED" for operators, never a founder identity or a raw id', () => {
    const out = html();
    expect(out).toContain('You');
    expect(out).toContain('Accounts');
    expect(out).toContain('INTAFACED');
    expect(out).not.toContain('founder');
    expect(out).not.toContain('TEST-user');
    plain(out);
  });
  it('maps actors the same way everywhere', () => {
    const names = new Map([['u1', 'Priya']]);
    expect(actorName('me', 'me', names)).toBe('You');
    expect(actorName('u1', 'me', names)).toBe('Priya');
    expect(actorName('system', 'me', names)).toBe('INTAFACED');
    expect(actorName('founder:abc', 'me', names)).toBe('INTAFACED');
    expect(actorName('op:abc', 'me', names)).toBe('INTAFACED');
    expect(actorName('stranger', 'me', names)).toBe('A team member');
  });
  it('shows exact amounts with the asset, masked destinations and plain verbs', () => {
    const out = html();
    expect(out).toContain('120.50');
    expect(out).toContain('USDT');
    expect(out).toContain('••••1234');
    expect(out).toContain('Payment: Captured');
    expect(out).toContain('Verification: Approved');
    expect(out).toContain('Payout requested');
    expect(out).toContain('Payout requests show when they were asked for and where they stand now.');
  });
});
