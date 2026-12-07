import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { PortalFailure } from '../components';
import { isNotLive, registerNotLive } from '../refusal';
import { DateTime, formatDateTime } from './DateTime';
import { countText, dateRange } from './FilterRow';
import { ageSeconds } from './Freshness';
import { pageOrArray, pagedResult } from './page';
import { StatusChip } from './StatusChip';
import { uiCopy } from './copy';

// TEST DATA only.
describe('StatusChip', () => {
  it('shows a status it does not know as the service sent it, in the quiet tone', () => {
    const out = renderToString(<StatusChip entity="invoice" value="mystery" />);
    expect(out).toContain('mystery');
    expect(out).toContain('pp-chip--progress');
  });
});

describe('DateTime', () => {
  it('shows something that is not a timestamp as it came, and never throws', () => {
    expect(formatDateTime('soon', 'en')).toBeNull();
    expect(renderToString(<DateTime value="soon" />)).toContain('soon');
    expect(renderToString(<DateTime value="2026-10-15T14:40:00Z" timeZone="UTC" />)).toMatch(/datetime="2026-10-15T14:40:00Z"/i);
  });
});

describe('freshness', () => {
  it('adds the lag the service reported to the time since the read', () => {
    const asOf = '2026-10-17T10:00:00.000Z';
    expect(ageSeconds(asOf, Date.parse('2026-10-17T10:02:00.000Z'))).toBe(120);
    expect(ageSeconds(asOf, Date.parse('2026-10-17T10:02:00.000Z'), 30)).toBe(150);
    expect(ageSeconds(asOf, Date.parse('2026-10-17T09:00:00.000Z'))).toBe(0);
  });
});

describe('filters', () => {
  const now = Date.parse('2026-10-17T10:00:00Z');
  it('turns a date choice into bounds, and leaves an open end open', () => {
    expect(dateRange('today', now)).toEqual({ from: '2026-10-17T00:00:00.000Z', to: '2026-10-18T00:00:00.000Z' });
    expect(dateRange('7d', now).from).toBe('2026-10-11T00:00:00.000Z');
    expect(dateRange('30d', now).from).toBe('2026-09-18T00:00:00.000Z');
    expect(dateRange('', now)).toEqual({});
    expect(dateRange('custom', now, { from: '2026-10-01', to: '' })).toEqual({ from: '2026-10-01T00:00:00.000Z' });
    expect(dateRange('custom', now, { from: '', to: '2026-10-05' })).toEqual({ to: '2026-10-06T00:00:00.000Z' });
  });
  it('counts honestly: a total only if the service gave one', () => {
    const { t } = uiCopy.forLocale('en');
    expect(countText(t, 25, true)).toBe('25 shown · Load more');
    expect(countText(t, 9, false)).toBe('9 shown');
    expect(countText(t, 25, true, 313)).toBe('313 results');
  });
});

describe('pages and arrays', () => {
  it('reads an array and a page the same way', () => {
    expect(pageOrArray([1, 2])).toEqual({ items: [1, 2], nextCursor: null });
    expect(pageOrArray({ items: [1], nextCursor: 'c2' })).toEqual({ items: [1], nextCursor: 'c2' });
    expect(pageOrArray({ items: [1] })).toEqual({ items: [1], nextCursor: null });
  });
  it('passes a refusal through untouched', () => {
    const failed = { ok: false as const, reason: 'error' as const, message: 'x' };
    expect(pagedResult<number>(failed)).toBe(failed);
  });
});

describe('failures and refusals', () => {
  const failure = (patch: object = {}) => ({ ok: false as const, reason: 'error' as const, message: 'x', ...patch });
  it('shows a switched-off feature as a card that names what it is waiting for', () => {
    registerNotLive({ 'pay.test_feature_off': () => 'Waiting for the TEST thing' });
    expect(isNotLive(failure({ code: 'pay.test_feature_off' }))).toBe(true);
    expect(isNotLive(failure({ code: 'pay.dispute_closed' }))).toBe(false);
    expect(renderToString(<PortalFailure result={failure({ code: 'pay.test_feature_off' })} />)).toContain('Waiting for the TEST thing');
    expect(renderToString(<PortalFailure result={failure({ code: 'pay.test_feature_off' })} notLive="Page-specific reason" />)).toContain(
      'Page-specific reason',
    );
    expect(renderToString(<PortalFailure result={failure({ code: 'pay.not_built' })} />)).toContain('INTAFACED has not switched this on');
  });
});
