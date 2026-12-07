import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { DateTime, formatDateTime } from './DateTime';
import { countText, dateRange } from './FilterRow';
import { ageSeconds } from './Freshness';
import { KpiStrip } from './Kpi';
import { ExactMoneyScope } from './ExactMoneyScope';
import { MoneyText } from './MoneyText';
import { pageOrArray, pagedResult } from './page';
import { StatusChip } from './StatusChip';
import { uiCopy } from './copy';

// TEST DATA only.
describe('StatusChip', () => {
  it('shows the word, the explanation and a tone, for old and new entities', () => {
    const paid = renderToString(<StatusChip entity="payment" value="captured" />);
    expect(paid).toContain('Paid');
    expect(paid).toContain('pp-chip--done');
    expect(renderToString(<StatusChip entity="invoice" value="draft" />)).toContain('Draft');
    expect(renderToString(<StatusChip entity="refund" value="failed" />)).toContain('pp-chip--failed');
    expect(renderToString(<StatusChip entity="payout" value="awaiting_approval" />)).toContain('pp-chip--action');
  });
  it('shows a status it does not know as the service sent it, in the quiet tone', () => {
    const out = renderToString(<StatusChip entity="invoice" value="mystery" />);
    expect(out).toContain('mystery');
    expect(out).toContain('pp-chip--progress');
  });
});

describe('DateTime', () => {
  it('is one format, with the year and the zone named', () => {
    expect(formatDateTime('2026-10-15T14:40:00Z', 'en', 'UTC')?.short).toBe('Oct 15, 2026, 2:40 PM UTC');
    expect(formatDateTime('2025-10-15T14:40:00Z', 'en', 'UTC')?.short).toBe('Oct 15, 2025, 2:40 PM UTC');
    expect(formatDateTime('2026-10-15T14:40:00Z', 'en', 'Asia/Makassar')?.short).toMatch(/Oct 15, 2026, 10:40 PM (GMT\+8|WITA)/);
  });
  it('shows a day bucket as a date, never as a time of day', () => {
    expect(renderToString(<DateTime value="2026-10-15T00:00:00.000Z" timeZone="UTC" dayOnly />)).toMatch(/>Oct 15, 2026</);
  });
  it('shows something that is not a timestamp as it came, and never throws', () => {
    expect(formatDateTime('soon', 'en')).toBeNull();
    expect(renderToString(<DateTime value="soon" />)).toContain('soon');
    expect(renderToString(<DateTime value="2026-10-15T14:40:00Z" timeZone="UTC" />)).toMatch(/datetime="2026-10-15T14:40:00Z"/i);
  });
});

describe('MoneyText', () => {
  it('shows fiat at two places with its asset, on one line, and keeps the exact figure in the tooltip', () => {
    const out = renderToString(<MoneyText value="12.345678" asset="USDT" />);
    expect(out).toContain('12.35');
    expect(out).toContain('title="12.345678 USDT"');
    expect(out).toContain('pp-nowrap');
  });
  it('is exact inside a review', () => {
    const out = renderToString(
      <ExactMoneyScope>
        <MoneyText value="12.345678" asset="USDT" />
      </ExactMoneyScope>,
    );
    expect(out).toContain('12.345678');
  });
  it('signs a fee as taken', () => {
    expect(renderToString(<MoneyText value="1.2" asset="USD" sign="minus" />)).toContain('−1.20');
    expect(renderToString(<MoneyText value="0" asset="USD" sign="minus" />)).not.toContain('−');
  });
  it('drops a zero line when asked, and tags test money', () => {
    expect(renderToString(<MoneyText value="0" asset="USD" hideZero />)).toBe('');
    expect(renderToString(<MoneyText value="1" asset="USD" test />)).toContain('TEST');
    expect(renderToString(<MoneyText value="1" asset="USD" />)).not.toContain('TEST');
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

describe('KpiStrip', () => {
  const tile = (n: number) => ({ label: `Tile ${n}`, period: 'Last 7 days', href: `/pay/payments?status=captured&n=${n}`, value: n });
  it('names every tile’s period and links it to the list it counts', () => {
    const out = renderToString(<KpiStrip label="Payments" tiles={[tile(1), tile(2), tile(3), tile(4)]} />);
    expect(out.match(/Last 7 days/g)).toHaveLength(4);
    expect(out.match(/href="\/pay\/payments/g)).toHaveLength(4);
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
