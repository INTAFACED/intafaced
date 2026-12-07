import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { NoticeDetail, NoticeList, NoticeMissing } from './notices/NoticeFeed';
import { feedNotices, isNoticeId, maintenancePhase, readNotice, type Notice } from './notices-api';
import type { ApiClient } from '../../shared/api';
import { entrySchema } from '../../shared/notify-reads';
import { noticeWireOutput } from '@intafaced/contracts/notify-call-schemas';

const notice = (over: Partial<Notice>): Notice =>
  noticeWireOutput.parse({
    id: '11111111-1111-4111-8111-111111111111',
    kind: 'announcement',
    title: 'Test notice',
    body: 'Test body',
    status: 'published',
    publishedAt: '2026-10-17T12:00:00.000Z',
    startsAt: null,
    endsAt: null,
    version: 1,
    changelog: null,
    asset: null,
    network: null,
    phase: null,
    category: null,
    audience: 'everyone',
    ...over,
  });

describe('public notice feed', () => {
  it('keeps announcements, maintenance and incidents and leaves changelog entries to their own page', () => {
    const rows = [
      notice({ kind: 'announcement', id: '11111111-1111-4111-8111-111111111111' }),
      notice({ kind: 'changelog', id: '22222222-2222-4222-8222-222222222222' }),
      notice({ kind: 'incident', id: '33333333-3333-4333-8333-333333333333', title: 'Incident one' }),
    ];
    expect(feedNotices(rows).map((row) => row.kind)).toEqual(['announcement', 'incident']);
    const page = renderToString(<NoticeList notices={rows} />);
    expect(page).toContain('Test notice');
    expect(page).toContain('Incident one');
    expect(page).toContain('/notice/33333333-3333-4333-8333-333333333333');
    expect(page).not.toContain('/notice/22222222');
  });

  it('shows a maintenance window with an unset end as not set, never as a made-up time', () => {
    const page = renderToString(<NoticeList notices={[notice({ kind: 'maintenance', startsAt: '2026-10-20T01:00:00.000Z' })]} />);
    expect(page).toContain('Window 2026-10-20 to not set');
    expect(page.replace(/<!-- -->/g, '')).toContain('Maintenance · Started, end not set');
    expect(page).not.toContain('In progress');
  });

  it('shows a fee change with the minute it takes effect, and that orders placed before keep their fees', () => {
    const row = notice({ kind: 'fee_change', startsAt: '2026-11-01T00:00:00.000Z', endsAt: null });
    expect(entrySchema.parse(row).kind).toBe('fee_change');
    const page = renderToString(<NoticeList notices={[row]} />).replace(/<!-- -->/g, '');
    expect(page).toContain('Fee change');
    expect(page).toContain(
      '<time data-testid="notice-effective" dateTime="2026-11-01T00:00:00.000Z">Takes effect 2026-11-01 00:00:00 UTC</time>',
    );
    expect(page).toContain('Orders placed before then keep the fees in force when they were placed.');
    expect(page).not.toContain('Window');
  });

  it('reads a reference that is not a notice id as not published without calling the service', () => {
    expect(isNoticeId('abc')).toBe(false);
    expect(isNoticeId('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(renderToString(<NoticeDetail id="abc" />)).toBe(renderToString(<NoticeMissing />));
    expect(renderToString(<NoticeDetail id={null} />)).toContain('This notice is not published');
  });

  it('reads a notice the service says does not exist as not published, and any other refusal as a failed read', async () => {
    const api = (code: string) => {
      const refuse = async () => ({ ok: false, reason: 'error', message: 'x', code });
      return { query: refuse, call: refuse } as unknown as ApiClient;
    };
    const id = '11111111-1111-4111-8111-111111111111';
    expect(await readNotice(api('notify.notice_not_found'), id)).toEqual({ ok: true, data: null });
    expect(await readNotice(api('notify.unavailable'), id)).toMatchObject({ ok: false });
  });
});

describe('maintenance windows on /notice', () => {
  const now = Date.parse('2026-10-23T12:00:00.000Z');
  it('says scheduled before the start, in progress inside the window, completed after the end', () => {
    const m = (startsAt: string | null, endsAt: string | null) => notice({ kind: 'maintenance', startsAt, endsAt });
    expect(maintenancePhase(m('2026-10-24T00:00:00.000Z', '2026-10-24T01:00:00.000Z'), now)).toBe('scheduled');
    expect(maintenancePhase(m('2026-10-23T11:00:00.000Z', '2026-10-23T13:00:00.000Z'), now)).toBe('in_progress');
    expect(maintenancePhase(m('2026-10-23T09:00:00.000Z', '2026-10-23T10:00:00.000Z'), now)).toBe('completed');
  });

  it('never calls a window in progress without a start and an end it can read', () => {
    const m = (startsAt: string | null, endsAt: string | null) => notice({ kind: 'maintenance', startsAt, endsAt });
    expect(maintenancePhase(m(null, null), now)).toBe('time_unset');
    expect(maintenancePhase(m('2026-13-40', '2026-10-23T13:00:00.000Z'), now)).toBe('time_unset');
    expect(maintenancePhase(m('2026-10-20T00:00:00.000Z', 'later'), now)).toBe('time_unset');
    expect(maintenancePhase(m('2025-10-20T00:00:00.000Z', null), now)).toBe('end_unset');
    expect(maintenancePhase(m('2027-10-20T00:00:00.000Z', null), now)).toBe('scheduled');
    expect(maintenancePhase(m('2026-10-23T09:00:00.000Z', '2026-10-23T10:00:00.000Z'), now)).toBe('completed');
    expect(maintenancePhase(notice({ kind: 'announcement' }), now)).toBeNull();
  });
});
