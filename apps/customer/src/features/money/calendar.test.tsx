import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
vi.mock('./components', async (original) => {
  const real = await original<typeof import('./components')>();
  return { ...real, useBankRecord: vi.fn(real.useBankRecord) };
});
import { CalendarRoom } from './calendar/Calendar';
import { useBankRecord } from './components';
import { type CalendarView } from './contracts';

/** BK-acct-10 screen half (J-bank-06 #5): the money calendar's grid, list and source notes. */

const view = (patch: Partial<CalendarView> = {}): CalendarView => ({
  from: '2026-11-01T00:00:00.000Z',
  to: '2026-12-01T00:00:00.000Z',
  items: [],
  sources: [
    { source: 'standing_orders', state: 'ok', count: 1, code: null, complete: true },
    { source: 'bills', state: 'ok', count: 0, code: 'bank.bills_psp_unset', complete: true },
    { source: 'direct_debits', state: 'ok', count: 1, code: null, complete: false },
    { source: 'loans', state: 'not_set', count: 2, code: 'bank.loan_schedule_unset', complete: true },
    { source: 'earn', state: 'unavailable', count: 0, code: 'bank.calendar_source_unavailable', complete: false },
  ],
  ...patch,
});

describe('the money calendar', () => {
  it('a partial source cannot certify an empty month (#9749)', () => {
    vi.mocked(useBankRecord).mockReturnValueOnce({
      resource: {
        status: 'ready',
        data: view({
          items: [],
          sources: [{ source: 'standing_orders', state: 'ok', count: 0, code: null, complete: false }],
        }),
      },
      reload: vi.fn(),
    });
    const html = renderToStaticMarkup(<CalendarRoom />);
    expect(html).toContain('Only the first 50 records were read');
    expect(html).not.toContain('Nothing is dated in');
    expect(html).toContain('Nothing to show here.');
  });
});
