import { renderToString } from 'react-dom/server';
import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest';

import { NextRun } from './Subscriptions';
import { feeStory, percentOfBps, starterFeeStory } from '../ui/fee-story';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the next run of a subscription', () => {
  it('names a time that is still to come', () => {
    const future = new Date(TEST_NOW_MS + 3 * 86_400_000).toISOString();
    const out = renderToString(<NextRun status="active" nextRunAt={future} />);
    expect(out).toContain('<time');
    expect(out).not.toContain('Overdue');
  });
  it('says the run has not been recorded when the date has passed, and never calls it "next"', () => {
    const out = renderToString(<NextRun status="active" nextRunAt="2026-10-17T00:00:00.000Z" />);
    expect(out).toContain('Overdue: the scheduled run at ');
    expect(out).toContain('has not been recorded');
    expect(out).not.toContain('<time');
  });
  it('says nothing is due while the schedule is paused', () => {
    expect(renderToString(<NextRun status="paused" nextRunAt="2026-10-17T00:00:00.000Z" />)).toContain('No further run');
  });
});

describe('the one fee statement', () => {
  it('uses percent, marks a TEST value only when the server does, and never says basis points', () => {
    expect(percentOfBps(250)).toBe('2.50%');
    expect(percentOfBps(5)).toBe('0.05%');
    const starter = { bps: 250, source: 'local_test' as const };
    expect(feeStory({ feeBps: 250, starterFee: starter })).toBe('Starter fee 2.50% (TEST value) — taken when a payment settles');
    expect(feeStory({ feeBps: 250 })).toBe('Fee 2.50% — taken when a payment settles');
    expect(feeStory({ feeBps: 100, starterFee: starter })).toBe('Fee 1.00% — taken when a payment settles');
    expect(feeStory({ feeBps: null })).toBe('No rate is set on your account.');
    expect(feeStory(null)).toBe('No rate is set on your account.');
    expect(starterFeeStory(starter)).toBe('Starter fee 2.50% (TEST value) — taken when a payment settles');
    expect(starterFeeStory(null)).toBeNull();
  });
});
