import { describe, expect, it } from 'vitest';
import {
  DEFAULT_COMBINED_PREFS,
  NOTIFY_COMBINED_PAGE_OFFSET_UNSET,
  NotifyCombinedPageLimitUnsetError,
  NotifyCombinedPageOffsetUnsetError,
  assertCombinedPageOffset,
  channelsToSendNow,
  pagePlanDecisions,
  pagePlanSendChannels,
  planFanoutDelivery,
  safePagePlanDecisions,
} from './combined.js';

const NON_FINITE_OFFSETS = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY] as const;

function refusedOffset(run: () => unknown): Error & { code?: string } {
  try {
    const page = run();
    throw new Error(`returned a page: ${JSON.stringify(page)}`);
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('returned a page:')) throw e;
    return e as Error & { code?: string };
  }
}

describe('pagePlanDecisions / pagePlanSendChannels non-finite offset', () => {
  it('NaN or Infinity offset with a finite limit refuses and does not return an empty page', () => {
    const plan = planFanoutDelivery(DEFAULT_COMBINED_PREFS, ['inapp', 'email', 'sms'], 'critical');
    expect(plan.length).toBeGreaterThan(1);
    const sends = channelsToSendNow(plan);
    expect(sends.length).toBeGreaterThan(1);

    for (const offset of NON_FINITE_OFFSETS) {
      for (const run of [() => pagePlanDecisions(plan, { offset, limit: 1 }), () => pagePlanSendChannels(plan, { offset, limit: 1 })]) {
        const e = refusedOffset(run);
        expect(e).toBeInstanceOf(Error);
        expect(e).not.toBeInstanceOf(NotifyCombinedPageLimitUnsetError);
        expect(e.name).toBe('NotifyCombinedPageOffsetUnsetError');
        expect(e.code).toBe('notify.combined_page_offset_unset');
        expect(e.message).toBe('notify.combined_page_offset_unset');
      }
    }
  });

  it('omitted offset pages from 0; a finite offset still slices', () => {
    const plan = planFanoutDelivery(DEFAULT_COMBINED_PREFS, ['inapp', 'email', 'sms'], 'critical');
    const sends = channelsToSendNow(plan);
    expect(pagePlanDecisions(plan, { limit: 2 })).toEqual(plan.slice(0, 2));
    expect(pagePlanDecisions(plan, { offset: 0, limit: 2 })).toEqual(plan.slice(0, 2));
    expect(pagePlanDecisions(plan, { offset: 1, limit: 1 })).toEqual(plan.slice(1, 2));
    expect(pagePlanDecisions(plan, { offset: 1.9, limit: 1 })).toEqual(plan.slice(1, 2));
    expect(pagePlanSendChannels(plan, { limit: 2 })).toEqual(sends.slice(0, 2));
    expect(pagePlanSendChannels(plan, { offset: 0, limit: 1 })).toEqual(sends.slice(0, 1));
    expect(pagePlanSendChannels(plan, { offset: 1, limit: 1 })).toEqual(sends.slice(1, 2));
    expect(pagePlanDecisions(plan, { limit: 2 }).length).toBeGreaterThan(0);
    expect(pagePlanSendChannels(plan, { limit: 1 }).length).toBeGreaterThan(0);
  });
});

describe('combined page offset unset refuse', () => {
  it('both planners refuse a non-finite offset and do not invent a page size', () => {
    const plan = planFanoutDelivery(DEFAULT_COMBINED_PREFS, ['inapp', 'email', 'sms'], 'critical');
    for (const offset of NON_FINITE_OFFSETS) {
      expect(() => assertCombinedPageOffset(offset)).toThrow(NotifyCombinedPageOffsetUnsetError);
      expect(refusedOffset(() => pagePlanDecisions(plan, { offset, limit: plan.length }))).toBeInstanceOf(
        NotifyCombinedPageOffsetUnsetError,
      );
      expect(refusedOffset(() => pagePlanSendChannels(plan, { offset, limit: plan.length })).code).toBe(NOTIFY_COMBINED_PAGE_OFFSET_UNSET);
      expect(safePagePlanDecisions(plan, offset, 2)).toEqual([]);
    }
    expect(safePagePlanDecisions(plan, 0, Number.POSITIVE_INFINITY)).toEqual([]);
    expect(safePagePlanDecisions(plan, 0, 2)).toEqual(plan.slice(0, 2));
    expect(pagePlanDecisions(plan, { limit: 1 })).toEqual(plan.slice(0, 1));
  });
});
