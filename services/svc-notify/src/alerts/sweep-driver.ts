import type { AlertService, AlertSweepReport } from './service.js';
import type { WatchRuleService } from './watch-rules.js';

export type AlertSweepRecorder = {
  readonly onComplete: (report: AlertSweepReport, at: Date) => void;
  readonly onError: (err: unknown) => void;
};

export async function runAlertSweepPass(alerts: AlertService, recorder: AlertSweepRecorder, watchRules?: WatchRuleService): Promise<void> {
  if (watchRules) {
    try {
      await watchRules.sync();
    } catch (err) {
      recorder.onError(err);
    }
  }
  try {
    const report = await alerts.evaluateDueAlerts();
    recorder.onComplete(report, new Date());
  } catch (err) {
    recorder.onError(err);
  }
}

export function serialSweep(pass: () => Promise<void>): () => Promise<void> {
  let running = false;
  return async () => {
    if (running) return;
    running = true;
    try {
      await pass();
    } finally {
      running = false;
    }
  };
}
