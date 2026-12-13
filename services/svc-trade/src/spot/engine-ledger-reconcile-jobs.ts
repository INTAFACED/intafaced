import type { Sql } from 'postgres';
import type { LedgerClient } from '@intafaced/ledger-client';
import { createJobHost, type JobHost } from '../futures/job-host.js';
import type { CounterpartOrder, EngineMarketList, ReconcileReport } from './matching-client.js';
import { runEngineLedgerReconcileTick, type EngineLedgerReconcileTickResult } from './engine-ledger-reconcile.js';

export interface EngineLedgerReconcileJobsConfig {
  enabled: boolean;
  intervalMs: number;
  autoDeleteUnfundedPending?: boolean;
}

export interface EngineLedgerReconcileJobsDeps {
  sql: Sql;
  ledger: Pick<LedgerClient, 'balance'>;
  matching: {
    reconcile(orders: readonly CounterpartOrder[]): Promise<ReconcileReport>;
    listMarkets(): Promise<EngineMarketList>;
  };
  config: EngineLedgerReconcileJobsConfig;
  onError?: (name: string, err: unknown) => void;
  onResult?: (result: EngineLedgerReconcileTickResult) => void;
}

export interface EngineLedgerReconcileJobsHandle {
  host: JobHost;
  stop(): void;
}

export function startEngineLedgerReconcileJobs(deps: EngineLedgerReconcileJobsDeps): EngineLedgerReconcileJobsHandle {
  const host = createJobHost({ onError: deps.onError });

  if (!deps.config.enabled) {
    return { host, stop: () => host.stopAll() };
  }

  host.every('trade.engine_ledger_reconcile', deps.config.intervalMs, async () => {
    const result = await runEngineLedgerReconcileTick({
      sql: deps.sql,
      ledger: deps.ledger,
      matching: deps.matching,
      autoDeleteUnfundedPending: deps.config.autoDeleteUnfundedPending !== false,
    });
    deps.onResult?.(result);
  });

  return { host, stop: () => host.stopAll() };
}
