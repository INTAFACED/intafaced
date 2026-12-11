import { afterEach, describe, expect, it, vi } from 'vitest';
import { startHoldUnknownSweepJobs } from './hold-unknown-sweep-jobs.js';

describe('dead-man switch job vs the hold-unknown kill switch', () => {
  const trade = {
    sweepHoldUnknown: async () => ({ examined: 0, booked: 0, absent: 0, stillUnknown: 0, alerts: [] }) as never,
    sweepCancelAllAfter: async () => ({ unavailable: 0, failed: 0 }),
  };
  it('still runs when the hold-unknown sweep is switched off', () => {
    const h = startHoldUnknownSweepJobs({ trade, config: { enabled: false, intervalMs: 60_000, cancelAllAfterIntervalMs: 5_000 } });
    expect(h.host.list().map((j: { name?: string } | string) => (typeof j === 'string' ? j : j.name))).toContain(
      'trade.cancel_all_after_sweep',
    );
    h.stop();
  });
  it('is registered alongside the recovery sweeps when enabled', () => {
    const h = startHoldUnknownSweepJobs({ trade, config: { enabled: true, intervalMs: 60_000, cancelAllAfterIntervalMs: 5_000 } });
    const names = h.host.list().map((j: { name?: string } | string) => (typeof j === 'string' ? j : j.name));
    expect(names).toEqual(expect.arrayContaining(['trade.hold_unknown_sweep', 'trade.cancel_all_after_sweep']));
    h.stop();
  });
});

describe('the unpaid-fill and closed-hold controls', () => {
  afterEach(() => void vi.useRealTimers());

  const unpaidFill = { marketId: 'm', sequence: 1, fillId: 'f', error: 'ledger unavailable' };
  const stranded = { orderId: 'o', userId: 'u', assetId: 'BTC', amount: '1', status: 'cancelled' as const };
  const trade = (found: boolean) => ({
    sweepHoldUnknown: async () => ({ examined: 0, booked: 0, absent: 0, stillUnknown: 0, alerts: [] }) as never,
    sweepUnbookedFills: async () => ({ examined: 1, paid: 0, alreadyBooked: 0, unpaid: found ? [unpaidFill] : [], unclosed: [] }),
    checkClosedOrderHolds: async () => ({ examined: 1, stranded: found ? [stranded] : [] }),
  });

  it('run on the default-on sweep host and alert on what they find, every tick', async () => {
    vi.useFakeTimers();
    const unpaidAlerts: unknown[] = [];
    const strandedAlerts: unknown[] = [];
    const h = startHoldUnknownSweepJobs({
      trade: trade(true),
      config: { enabled: true, intervalMs: 60_000 },
      onUnpaidFillAlert: (r) => unpaidAlerts.push(r),
      onStrandedHoldAlert: (r) => strandedAlerts.push(r),
    });
    expect(h.host.list()).toEqual(expect.arrayContaining(['trade.unbooked_fill_sweep', 'trade.closed_order_hold_check']));
    await vi.advanceTimersByTimeAsync(120_000);
    expect(unpaidAlerts).toHaveLength(2);
    expect(unpaidAlerts[0]).toMatchObject({ unpaid: [unpaidFill] });
    expect(strandedAlerts).toHaveLength(2);
    expect(strandedAlerts[0]).toMatchObject({ stranded: [stranded] });
    h.stop();
  });

  it('stay quiet when nothing is unpaid or stranded', async () => {
    vi.useFakeTimers();
    const alerts: unknown[] = [];
    const h = startHoldUnknownSweepJobs({
      trade: trade(false),
      config: { enabled: true, intervalMs: 60_000 },
      onUnpaidFillAlert: (r) => alerts.push(r),
      onStrandedHoldAlert: (r) => alerts.push(r),
    });
    await vi.advanceTimersByTimeAsync(120_000);
    expect(alerts).toEqual([]);
    h.stop();
  });
});
