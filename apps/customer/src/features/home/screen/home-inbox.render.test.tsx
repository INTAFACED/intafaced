import { renderToString } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboxState } from '../../notifications';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => ({ ...real.currentPreferences(), timeZone: 'UTC' }) };
});

const inbox = vi.hoisted(() => ({ state: { status: 'loading' } as InboxState }));
vi.mock('./deps', async (original) => {
  const real = await original<typeof import('./deps')>();
  return {
    ...real,
    useInboxView: () => ({ inbox: { read: () => undefined, reload: () => undefined }, state: inbox.state, markets: new Map() }),
  };
});

const testBuild = vi.hoisted(() => ({ on: true }));
vi.mock('../../../shared/test-build', async (original) => {
  const real = await original<typeof import('../../../shared/test-build')>();
  return { ...real, isTestBuild: () => testBuild.on };
});

import { HomeInbox, useLatestNotice } from './HomeInbox';
import type { NeedsYouShown } from './work-list';

const Inbox = ({ needsYou = null }: { needsYou?: NeedsYouShown | null }) => <HomeInbox notice={useLatestNotice(needsYou)} />;

const credited = {
  id: '00000000-0000-4000-8000-000000000002',
  userId: 'user-a',
  kind: 'pay.deposit.credited',
  titleKey: 'notify.deposit.credited.title',
  bodyKey: 'notify.deposit.credited.body',
  title: 'Deposit credited',
  body: '100 USDT has arrived',
  params: { amount: '100', asset: 'USDT' },
  href: null,
  severity: 'info' as const,
  readAt: null,
  createdAt: '2026-10-30T00:00:00Z',
};

describe('The newest inbox row on Home (J-home-ia-11 #3)', () => {
  beforeEach(() => {
    testBuild.on = true;
  });

  it('draws the newest notification as the inbox row, TEST on a test build, with a link to the rest', () => {
    inbox.state = { status: 'ready', items: [credited], nextCursor: null };
    const html = renderToString(<Inbox />);
    expect(html).toContain('data-testid="home-inbox"');
    expect(html.match(/data-testid="nf-row"/g) ?? []).toHaveLength(1);
    expect(html).toMatch(/data-testid="nf-test"[^>]*>TEST</);
    expect(html).toContain('href="/notifications"');
  });

  it('labels nothing TEST on a live build', () => {
    testBuild.on = false;
    inbox.state = { status: 'ready', items: [credited], nextCursor: null };
    const html = renderToString(<Inbox />);
    expect(html).toContain('data-testid="nf-row"');
    expect(html).not.toContain('data-testid="nf-test"');
  });

  it('draws nothing while loading, for an empty inbox, or when the inbox does not answer', () => {
    inbox.state = { status: 'loading' };
    expect(renderToString(<Inbox />)).toBe('');
    inbox.state = { status: 'ready', items: [], nextCursor: null };
    expect(renderToString(<Inbox />)).toBe('');
    inbox.state = { status: 'failed', failure: { ok: false, reason: 'down', code: 'notify.unavailable', status: 503 } as never };
    expect(renderToString(<Inbox />)).toBe('');
  });

  const NOTICE_KEY = 'factor-changed:user-a:1';
  const newDevice = {
    ...credited,
    id: '00000000-0000-4000-8000-000000000003',
    kind: 'identity.security.new_device',
    titleKey: 'notify.identity.security.new_device.title',
    bodyKey: 'notify.identity.security.new_device.body',
    title: 'New device sign-in',
    body: 'A new device was approved and signed in to your account.',
    params: { noticeKey: NOTICE_KEY },
    href: '/uc/safe',
    severity: 'action' as const,
    createdAt: '2026-10-31T00:00:00Z',
  };
  const carried: NeedsYouShown = { settled: true, noticeKeys: new Set([NOTICE_KEY]) };

  it('shows the newest row "Needs you" does not already carry', () => {
    inbox.state = { status: 'ready', items: [newDevice, credited], nextCursor: null };
    const html = renderToString(<Inbox needsYou={carried} />);
    expect(html.match(/data-testid="nf-row"/g) ?? []).toHaveLength(1);
    expect(html).toContain('100 USDT');
    expect(html).not.toContain('New device sign-in');
  });

  it('shows the new-device notice itself when "Needs you" does not carry it: off the page, or another sign-in', () => {
    inbox.state = { status: 'ready', items: [newDevice, credited], nextCursor: null };
    for (const needsYou of [null, { settled: true, noticeKeys: new Set(['factor-changed:user-a:7']) }]) {
      const html = renderToString(<Inbox needsYou={needsYou} />);
      expect(html.match(/data-testid="nf-row"/g) ?? []).toHaveLength(1);
      expect(html).toContain('New device sign-in');
    }
  });

  it('draws nothing while "Needs you" is still loading, so the row never changes under the reader', () => {
    inbox.state = { status: 'ready', items: [newDevice, credited], nextCursor: null };
    expect(renderToString(<Inbox needsYou={{ settled: false, noticeKeys: new Set() }} />)).toBe('');
  });
});
