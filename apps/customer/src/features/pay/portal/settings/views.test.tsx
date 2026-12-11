import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
// Server rendering has no external store snapshot for the language preference; read it directly.
vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import type { ReactElement } from 'react';
import type { Resource } from '../../../../shared/resource';
import type { PortalApi } from '../api';
import type { ListState } from '../hooks';
import { NotificationsView } from './Notifications';
import * as p from '../schemas';
// Everything below is TEST DATA written for these tests. None of it is a real merchant, customer or amount.
const portal = {} as PortalApi;
const html = (node: ReactElement) => renderToString(node);
const ready = <T,>(data: T): Resource<T> => ({ status: 'ready', data });
const list = <T,>(items: T[], hasMore = false): ListState<T> => ({ status: 'ready', items, hasMore, more: 'idle' });
const noop = () => undefined;
describe('notifications', () => {
  const note = (patch: Partial<p.Notification> = {}): p.Notification => ({
    notificationId: 'n1',
    kind: 'dispute_opened',
    title: 'A customer challenged a payment',
    body: 'Payment pay-0001',
    subjectType: 'dispute',
    subjectId: 'dsp-1',
    createdAt: '2026-10-15T08:00:00.000Z',
    readAt: null,
    ...patch,
  });
  const prefs = ready<p.Preference[]>(
    p.notificationKinds.map((kind) => ({
      kind,
      inApp: kind !== 'team_change',
      threshold: kind === 'limit_threshold' ? '500.5' : null,
      updatedBy: kind === 'team_change' ? 'user-finance' : null,
      updatedAt: kind === 'team_change' ? '2026-10-15T07:00:00.000Z' : null,
    })),
  );
  const changes = list<p.PreferenceChange>([
    { seq: '3', kind: 'limit_threshold', inApp: true, threshold: '500.5', actorId: 'me-1', createdAt: '2026-10-15T07:30:00.000Z' },
    { seq: '2', kind: 'team_change', inApp: false, threshold: null, actorId: 'user-finance', createdAt: '2026-10-15T07:00:00.000Z' },
    { seq: '1', kind: 'export_ready', inApp: true, threshold: null, actorId: 'user-gone', createdAt: '2026-10-15T06:00:00.000Z' },
  ]);
  const render = (
    view: 'feed' | 'preferences',
    feed: ListState<p.Notification>,
    history: ListState<p.PreferenceChange> = changes,
    lockedReason: string | null = null,
  ) =>
    html(
      <NotificationsView
        portal={portal}
        view={view}
        setView={noop}
        feed={feed}
        kind=""
        setKind={noop}
        unreadOnly={false}
        setUnreadOnly={noop}
        prefs={prefs}
        loadMore={noop}
        reload={noop}
        reloadPrefs={noop}
        history={history}
        loadMoreHistory={noop}
        reloadHistory={noop}
        names={new Map([['user-finance', 'Accounts']])}
        myUserId="me-1"
        lockedReason={lockedReason}
      />,
    );
  it('greys every preference with the reason for a person who may not change them (J-merchant-01 #6)', () => {
    const open = render('preferences', list<p.Notification>([]));
    expect(open).not.toContain('class="pp-pref" aria-disabled');
    expect(open).not.toMatch(/<input[^>]*type="checkbox"[^>]*disabled/);
    const out = render('preferences', list<p.Notification>([]), changes, 'Needs notifications.manage');
    const rows = out.split('data-testid="pp-pref"').slice(1);
    expect(rows).toHaveLength(p.notificationKinds.length);
    for (const row of rows) {
      expect(row).toMatch(/<input[^>]*type="checkbox"[^>]*disabled=""/);
      expect(row).toMatch(/<button[^>]*disabled=""[^>]*>Save</);
      expect(row).toContain('Needs notifications.manage');
    }
    // The threshold field cannot be typed into either.
    expect(out).toMatch(/<input[^>]*inputMode="decimal"[^>]*disabled=""|<input[^>]*disabled=""[^>]*inputMode="decimal"/);
  });
});
