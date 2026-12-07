import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => ({ ...real.currentPreferences(), timeZone: 'UTC' }) };
});

import { NoticeRow } from './Notices';
import type { HomeNotice } from './notice-model';

const notice = (over: Partial<HomeNotice>): HomeNotice => ({
  id: '00000000-0000-4000-8000-000000000001',
  kind: 'announcement',
  title: 'TEST <b>notice</b>',
  body: 'TEST body',
  status: 'published',
  publishedAt: '2026-10-23T00:00:00Z',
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

describe('A notice on Home (HM-widgets-03)', () => {
  it('gives a maintenance window its end time, or says none was published', () => {
    const until = renderToString(<NoticeRow notice={notice({ kind: 'maintenance', endsAt: '2026-10-23T05:00:00Z' })} banner />);
    expect(until).toContain('role="status"');
    expect(renderToString(<NoticeRow notice={notice({ kind: 'incident' })} banner />)).toContain('role="alert"');
    expect(until).toContain('Until 23 Oct, 05:00 UTC');
    expect(until).not.toContain('href="/notice"');
    expect(renderToString(<NoticeRow notice={notice({ kind: 'maintenance' })} banner />)).toContain('No end time published');
  });
});
