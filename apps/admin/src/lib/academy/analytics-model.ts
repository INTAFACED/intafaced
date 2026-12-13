import type {
  AcademyLearnerSummaries,
  AcademyOpsMetrics,
  AcademyReportCentreTask,
  AcademyReportCentreTasks,
} from '@intafaced/contracts/academy-analytics';
import type { Part } from '@/lib/part';

export type { AcademyReportCentreTask };

export const ACTIVITY_DAYS = 14;

export interface AnalyticsView {
  readonly activity: Part<AcademyOpsMetrics>;
  readonly summaries: Part<AcademyLearnerSummaries>;
  readonly tag: string | null;
}

export interface ReportsView {
  readonly tasks: Part<AcademyReportCentreTasks>;
  readonly asOf: string;
}

export type ReportsDeskReply =
  | { readonly ok: true; readonly what: string; readonly task?: AcademyReportCentreTask }
  | {
      readonly ok: false;
      readonly title: string;
      readonly body: string;
      readonly next: string;
      readonly code: string | null;
      readonly changed: 'no' | 'unknown';
    };

const DAY_MS = 86_400_000;
const utcDay = (t: number) => new Date(t).toISOString().slice(0, 10);

export function activityWindow(now: Date): { from: string; to: string } {
  return { from: utcDay(now.getTime() - (ACTIVITY_DAYS - 1) * DAY_MS), to: utcDay(now.getTime()) };
}

export function cellText(cell: { value: number | null; reason: string | null }): string {
  return cell.value === null ? 'not recorded' : String(cell.value);
}

const STATE_WORDS: Record<AcademyReportCentreTask['state'], string> = {
  queued: 'Requested',
  running: 'Running',
  done: 'Finished',
  aborted: 'Aborted',
  failed: 'Failed',
};

export function stateText(task: AcademyReportCentreTask): string {
  return task.expired ? 'Expired' : STATE_WORDS[task.state];
}
