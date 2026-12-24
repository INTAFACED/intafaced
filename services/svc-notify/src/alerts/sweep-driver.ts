import type { AlertService, AlertSweepReport } from './service.js';
import type { WatchRuleService } from './watch-rules.js';

export type AlertSweepRecorder = {
  readonly onComplete: (report: AlertSweepReport, at: Date) => void;
  readonly onError: (err: unknown) => void;
};

export async function runAlertSweepPass(
  alerts: AlertService,
  recorder: AlertSweepRecorder,
  watchRules?: WatchRuleService,
): Promise<boolean> {
  let busy = false;
  if (watchRules) {
    try {
      const report = await watchRules.sync();
      if (report.rules > 0) busy = true;
    } catch (err) {
      recorder.onError(err);
      busy = true;
    }
  }
  try {
    const report = await alerts.evaluateDueAlerts();
    recorder.onComplete(report, new Date());
    if (report.markets > 0) busy = true;
  } catch (err) {
    recorder.onError(err);
    busy = true;
  }
  return busy;
}

export function serialSweep<T>(pass: () => Promise<T>): () => Promise<T | undefined> {
  let running = false;
  return async () => {
    if (running) return undefined;
    running = true;
    try {
      return await pass();
    } finally {
      running = false;
    }
  };
}
