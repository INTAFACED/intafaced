import { createJobHost, type JobHost } from '../job-host.js';

export interface ConditionalJobsConfig {
  readonly enabled: boolean;
  readonly intervalMs: number | null;
}

export interface ConditionalJobsDeps {
  readonly config: ConditionalJobsConfig;
  readonly evaluate: () => Promise<unknown>;
  readonly onError?: (name: string, err: unknown) => void;
}

export interface ConditionalJobsHandle {
  readonly host: JobHost;
  stop(): void;
}

export function conditionalTriggerScheduled(
  config: ConditionalJobsConfig,
): config is ConditionalJobsConfig & { readonly intervalMs: number } {
  return config.enabled === true && config.intervalMs != null;
}

export function startConditionalOrderJobs(deps: ConditionalJobsDeps): ConditionalJobsHandle {
  const host = createJobHost({ onError: deps.onError });
  if (!conditionalTriggerScheduled(deps.config)) {
    return { host, stop: () => host.stopAll() };
  }
  host.every('futures.conditional', deps.config.intervalMs, async () => {
    await deps.evaluate();
  });
  return { host, stop: () => host.stopAll() };
}
