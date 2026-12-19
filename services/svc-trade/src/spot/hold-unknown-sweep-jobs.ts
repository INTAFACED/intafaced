import { createJobHost, type JobHost } from '../futures/job-host.js';
import type { HoldUnknownSweepResult } from './hold-outcome.js';
import type { ClosedOrderHoldCheckResult, UnbookedFillSweepResult } from './trade-service/fill-booking.js';

export interface HoldUnknownSweepJobsConfig {
  enabled: boolean;
  intervalMs: number;
  cancelAllAfterIntervalMs?: number;
}

export interface HoldUnknownSweepJobsDeps {
  trade: {
    sweepHoldUnknown(limit?: number): Promise<HoldUnknownSweepResult>;
    sweepBracketExits?(graceMs: number, limit?: number): Promise<{ unavailable: number; failed: number }>;
    sweepCancelAllAfter?(): Promise<{ unavailable: number; failed: number }>;
    sweepUnbookedFills?(): Promise<UnbookedFillSweepResult>;
    checkClosedOrderHolds?(): Promise<ClosedOrderHoldCheckResult>;
  };
  config: HoldUnknownSweepJobsConfig;
  onError?: (name: string, err: unknown) => void;
  onResult?: (result: HoldUnknownSweepResult) => void;
  onBracketAlert?: (result: { unavailable: number; failed: number }) => void;
  onCancelAllAfterAlert?: (result: { unavailable: number; failed: number }) => void;
  onUnpaidFillAlert?: (result: UnbookedFillSweepResult) => void;
  onStrandedHoldAlert?: (result: ClosedOrderHoldCheckResult) => void;
}

export interface HoldUnknownSweepJobsHandle {
  host: JobHost;
  stop(): void;
}

export function startHoldUnknownSweepJobs(deps: HoldUnknownSweepJobsDeps): HoldUnknownSweepJobsHandle {
  const host = createJobHost({ onError: deps.onError });

  if (deps.trade.sweepCancelAllAfter) {
    const sweepCaa = deps.trade.sweepCancelAllAfter.bind(deps.trade);
    host.every('trade.cancel_all_after_sweep', deps.config.cancelAllAfterIntervalMs ?? deps.config.intervalMs, async () => {
      const result = await sweepCaa();
      if (result.unavailable > 0 || result.failed > 0) deps.onCancelAllAfterAlert?.(result);
    });
  }

  if (!deps.config.enabled) {
    return { host, stop: () => host.stopAll() };
  }

  host.every('trade.hold_unknown_sweep', deps.config.intervalMs, async () => {
    const result = await deps.trade.sweepHoldUnknown();
    deps.onResult?.(result);
  });

  if (deps.trade.sweepUnbookedFills) {
    const sweep = deps.trade.sweepUnbookedFills.bind(deps.trade);
    host.every('trade.unbooked_fill_sweep', deps.config.intervalMs, async () => {
      const result = await sweep();
      if (result.unpaid.length > 0 || result.unclosed.length > 0) deps.onUnpaidFillAlert?.(result);
    });
  }

  if (deps.trade.checkClosedOrderHolds) {
    const check = deps.trade.checkClosedOrderHolds.bind(deps.trade);
    host.every('trade.closed_order_hold_check', deps.config.intervalMs, async () => {
      const result = await check();
      if (result.stranded.length > 0) deps.onStrandedHoldAlert?.(result);
    });
  }

  if (deps.trade.sweepBracketExits) {
    const sweep = deps.trade.sweepBracketExits.bind(deps.trade);
    host.every('trade.bracket_exit_sweep', deps.config.intervalMs, async () => {
      const result = await sweep(deps.config.intervalMs * 2);
      if (result.unavailable > 0 || result.failed > 0) deps.onBracketAlert?.(result);
    });
  }

  return { host, stop: () => host.stopAll() };
}
