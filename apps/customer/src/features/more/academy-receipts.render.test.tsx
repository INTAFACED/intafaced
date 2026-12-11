// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

const { account, certId, grantKey } = vi.hoisted(() => {
  const account = '11111111-1111-4111-8111-111111111111';
  return { account, certId: 'TEST-foundations', grantKey: `cert:${account}:TEST-foundations` };
});

// The certificates room is drawn for a signed-in account whose grant came back: the session names the account, the
// action holds the grant the service returned, and every read stays loading.
vi.mock('../session', async (original) => {
  const real = await original<typeof import('../session')>();
  return {
    ...real,
    useSession: () => ({ ...real.useSession(), userId: account }),
    useApi: () => ({ call: () => new Promise(() => undefined), canWrite: () => true }),
  };
});
vi.mock('./academy-reader/academy-action-kit', async (original) => {
  const real = await original<typeof import('./academy-reader/academy-action-kit')>();
  const grant = {
    grant: { userId: account, certId, grantedAt: '2026-12-01T10:00:00.000Z', idempotencyKey: grantKey },
    alreadyGranted: false,
    xp: { emitted: false, reason: 'TEST xp off' },
    perks: { status: 'refuse', message: 'TEST perks off', code: 'identity.perks_off' },
  };
  return {
    ...real,
    useKitAcademyAction: () =>
      new Proxy(
        {
          result: { ok: true, data: grant },
          feedback: null,
          dialog: null,
          busy: false,
          snapshot: { status: 'none' },
          isCurrent: () => true,
          retire: () => undefined,
        } as Record<string | symbol, unknown>,
        { get: (target, key) => (key in target ? target[key] : () => undefined) },
      ),
  };
});

import { SessionProvider } from '../session';
import { AcademyCertificatesRoom } from './academy-catalogue/AcademyCertificatesRoom';
import { LessonArticle } from './academy-reader/LessonReader';
import type { LearningState } from './academy-learning-state';
import type { AcademyLocalizedItem } from '@intafaced/contracts/academy-learner-procedures';

/** A test fake holding only the fields the drawing reads; each field it writes is checked against T. */
const partial = <T,>(fields: Partial<T>): T => fields as T;
const html = (node: ReactNode) => renderToStaticMarkup(<SessionProvider>{node}</SessionProvider>);
const loading = { resource: { status: 'loading' as const }, reload: () => undefined };

// intafaced issue 13460: both receipts named the account by its raw internal id.
describe('academy receipts', () => {
  // The receipt's time reads against today (a past year is named), so today is pinned.
  beforeEach(() => vi.useFakeTimers({ now: Date.parse('2026-12-11T00:00:00Z'), toFake: ['Date'] }));
  afterEach(() => vi.useRealTimers());

  it('a certification receipt names the certificate and when it was granted, never the account id', () => {
    window.history.replaceState(null, '', `/academy/certificates?cert=${certId}`);
    const out = html(<AcademyCertificatesRoom signedIn />);
    const receipt = out.slice(out.indexOf('aria-label="Certification receipt"'));
    expect(receipt).toContain('dateTime="2026-12-01T10:00:00.000Z"');
    expect(receipt).not.toContain('>2026-12-01T10:00:00.000Z<');
    expect(receipt).toMatch(/>1 Dec, \d\d:\d\d</);
    expect(receipt).toContain(certId);
    expect(receipt).not.toContain(account);
    expect(receipt).not.toContain('Acting as account');
  });

  it('a lesson completion receipt names the lesson and when it was recorded, never the account id', () => {
    const lesson: AcademyLocalizedItem = {
      slug: 'TEST-reading',
      title: 'TEST reading the book',
      path: 'foundations',
      kind: 'lesson',
      order: 1,
      summary: 'TEST summary',
      estimatedMinutes: 5,
      body: 'TEST body',
      objectives: [],
      keyTerms: [],
      selfCheck: [],
      locale: 'en',
      fellBack: false,
      i18nStrategy: 'TEST',
    };
    const state = partial<LearningState>({
      reader: { resource: { status: 'ready', data: lesson }, reload: () => undefined },
      overview: loading,
      pending: null,
      receipt: { success: true, data: { userId: account, itemSlug: lesson.slug, completedAt: '2026-12-01T11:00:00.000Z' } },
      receiptMatches: true,
      certificateLink: '/academy/certificates',
      review: () => undefined,
    });
    const out = html(<LessonArticle state={state} certId="" action={{ disabled: false } as never} />);
    expect(out).toContain('dateTime="2026-12-01T11:00:00.000Z"');
    expect(out).not.toContain('>2026-12-01T11:00:00.000Z<');
    expect(out).toMatch(/>1 Dec, \d\d:\d\d</);
    expect(out).not.toContain(account);
    expect(out).not.toContain('Acting as account');
  });
});
