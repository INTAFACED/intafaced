import { describe, expect, it, vi } from 'vitest';
import { startEngineLedgerReconcileJobs } from './engine-ledger-reconcile-jobs.js';

describe('startEngineLedgerReconcileJobs', () => {
  it('disabled: host exists, no job scheduled', () => {
    const reconcile = vi.fn();
    const handle = startEngineLedgerReconcileJobs({
      sql: {} as never,
      ledger: { balance: vi.fn() },
      matching: { reconcile, listMarkets: vi.fn(async () => ({ markets: [] })) },
      config: { enabled: false, intervalMs: 60_000 },
    });
    expect(handle.host.list()).toEqual([]);
    expect(reconcile).not.toHaveBeenCalled();
    handle.stop();
  });
});
