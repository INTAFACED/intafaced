import { createJobHost, type JobHost } from '../futures/job-host.js';

export interface AlgoJobsConfig {
  enabled: boolean;
  intervalMs: number;
}

export interface AlgoJobsDeps {
  /** Usually the TradeService. Narrow on purpose — this job drives, it does not decide. */
  trade: { tickAllAlgos(): Promise<unknown> };
  config: AlgoJobsConfig;
  recordHeartbeat?: () => Promise<void>;
  onError?: (name: string, err: unknown) => void;
}

export interface AlgoJobsHandle {
  host: JobHost;
  stop(): void;
}

export function startAlgoJobs(deps: AlgoJobsDeps): AlgoJobsHandle {
  const host = createJobHost({ onError: deps.onError });

  if (!deps.config.enabled) {
    return { host, stop: () => host.stopAll() };
  }

  host.every('algo.twap', deps.config.intervalMs, async () => {
    await deps.recordHeartbeat?.();
    await deps.trade.tickAllAlgos();
    await deps.recordHeartbeat?.();
  });

  return { host, stop: () => host.stopAll() };
}
