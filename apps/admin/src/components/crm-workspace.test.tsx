import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CrmWorkspace, StaleDraftWarning, activityTitle, overdueLabel, sourceLine, sourceValue } from './crm-workspace';
import { sessionStatus } from './founder-session-bar';

const owners = [
  { userId: 'u-nitro', displayName: 'Nitro' },
  { userId: 'u-phantom', displayName: 'Phantom' },
];
const now = Date.parse('2026-10-15T10:00:00Z');

describe('activity log wording', () => {
  it('says who an enquiry was assigned to, using the referenceId', () => {
    expect(activityTitle({ kind: 'assigned', note: null, referenceId: 'u-phantom' }, owners).title).toBe('Assigned to Phantom');
    expect(activityTitle({ kind: 'assigned', note: null, referenceId: 'unknown' }, owners).title).toBe('Owner assigned');
  });
  it('turns a queued message kind into plain words and never shows the raw kind', () => {
    const entry = activityTitle({ kind: 'email_status', note: 'Message queued: call_invitation', referenceId: 'x' }, owners);
    expect(entry).toEqual({ title: 'Message queued: Call invitation', note: null });
  });
  it('does not call a reason-only log entry a stage change', () => {
    const entry = activityTitle({ kind: 'stage_changed', note: 'Moved the call', referenceId: 'req' }, owners);
    expect(entry.title).not.toMatch(/^Stage changed/);
    expect(entry.note).toBe('Moved the call');
  });
});

describe('overdue and source wording', () => {
  // "Today" and "1 day" are local calendar days, so pin the zone these dates are written for.
  const zone = process.env.TZ;
  beforeAll(() => {
    process.env.TZ = 'UTC';
  });
  afterAll(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });
  it('says "1 day overdue" for an earlier calendar day even when under 24 hours have passed, and "today" only for the same day', () => {
    expect(overdueLabel('2026-10-14T23:30:00Z', now)).toBe('1 day overdue'); // 10.5 hours ago, but yesterday
    expect(overdueLabel('2026-10-15T00:10:00Z', now)).toBe('Overdue today');
  });
  it("formats counts with the en-GB locale, not the Mac's", () => {
    const spy = vi.spyOn(Number.prototype, 'toLocaleString');
    try {
      expect(overdueLabel('2023-01-01T00:00:00Z', now)).toBe('1,383 days overdue');
      expect(spy).toHaveBeenCalledWith('en-GB');
    } finally {
      spy.mockRestore();
    }
  });
  it('labels overdue days, today, and nothing for the future', () => {
    expect(overdueLabel('2026-10-13T09:00:00Z', now)).toBe('2 days overdue');
    expect(overdueLabel('2026-10-14T09:00:00Z', now)).toBe('1 day overdue');
    expect(overdueLabel('2026-10-15T08:00:00Z', now)).toBe('Overdue today');
    expect(overdueLabel('2026-10-16T08:00:00Z', now)).toBeNull();
  });
  it('hides an unknown source and collapses identical ones', () => {
    expect(sourceValue('Deck', 'Email')).toBe('Deck · latest Email');
    expect(sourceValue(undefined, null)).toBeNull();
    expect(sourceLine(undefined, null)).toBeNull();
    expect(sourceLine('Deck', 'Deck')).toBe('Source: Deck');
    expect(sourceLine('Deck', 'Email')).toBe('Source: Deck · latest Email');
    expect(sourceLine(null, 'Email')).toBe('Source: Email');
  });
});

describe('session bar clock', () => {
  const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString();
  it('shows nothing before the browser mounts, then the end time, then a warning from 10 minutes out', () => {
    expect(sessionStatus(at(60), null)).toBeNull();
    expect(sessionStatus(at(60), now)).toMatchObject({ warning: false, text: expect.stringMatching(/^Session ends \d{2}:\d{2}$/) });
    expect(sessionStatus(at(8), now)).toEqual({ warning: true, text: 'Session ends in 8 min — save your work' });
    expect(sessionStatus(at(10), now)?.warning).toBe(true);
    expect(sessionStatus(at(-1), now)?.warning).toBe(true);
    expect(sessionStatus(at(-1), now)?.expired).toBe(true);
    expect(sessionStatus(at(8), now)?.expired).toBeUndefined();
  });
});

describe('workspace shell', () => {
  it('offers a Filters button for phones, one Enquiries title and tab, and no skip link of its own (the page layout holds it)', () => {
    const html = renderToStaticMarkup(<CrmWorkspace csrf="csrf" userId="u-nitro" />);
    expect(html).not.toContain('Skip to enquiries');
    expect(html).toContain('adm-filters-toggle');
    expect(html).toContain('id="crm-enquiries"');
    expect(html.match(/>Enquiries</g)?.length).toBe(2);
    expect(html).not.toContain('Sign in');
  });
});

describe('stale draft warning', () => {
  it('leads with the refused save only when a save was just refused', () => {
    expect(renderToStaticMarkup(<StaleDraftWarning busy={false} onDiscard={() => undefined} />)).not.toContain('Your save was refused.');
    const refused = renderToStaticMarkup(<StaleDraftWarning busy={false} refused onDiscard={() => undefined} />);
    expect(refused.indexOf('Your save was refused.')).toBeGreaterThan(-1);
    expect(refused.indexOf('Your save was refused.')).toBeLessThan(refused.indexOf('This enquiry has changed'));
  });
});
