import type { QuantEscapeCorpus, QuantQuotaProfile } from '@intafaced/contracts';
import type { Part } from '@/lib/part';

const LIMITS_DESK_OPS = ['set', 'sandbox', 'assign', 'corpus'] as const;
export type LimitsDeskOp = (typeof LIMITS_DESK_OPS)[number];
export const isLimitsDeskOp = (op: unknown): op is LimitsDeskOp => (LIMITS_DESK_OPS as readonly unknown[]).includes(op);

export interface LimitsDeskView {
  readonly asOf: string;
  readonly profile: Part<QuantQuotaProfile>;
}

export type LimitsDeskReply =
  | { readonly ok: true; readonly what: string; readonly corpus: QuantEscapeCorpus | null }
  | {
      readonly ok: false;
      readonly title: string;
      readonly body: string;
      readonly next: string;
      readonly code: string | null;
      readonly changed: 'no' | 'unknown';
    };

export const NOT_LISTED = {
  ok: false,
  title: 'That action is not on this desk',
  body: 'The plan limits desk lists set a quota limit, set a sandbox limit, assign an account to a plan and run the escape corpus. Nothing else is passed on.',
  next: 'Nothing was changed.',
  code: 'admin.action_not_listed',
  changed: 'no',
} as const satisfies LimitsDeskReply;

export const RESOURCE_WORDS = {
  strategies: 'Saved strategies (source files)',
  versions: 'Versions per strategy',
  concurrent_runs: 'Concurrent runs',
  paper_runs: 'Paper runs',
  runs: 'Stored runs',
  log_lines: 'Stored log lines',
  storage: 'Source and result storage (bytes)',
  collaborators: 'Collaborators per strategy',
  notifications: 'Notifications per day',
} as const;

export const SANDBOX_WORDS = {
  wall_clock_ms: 'Wall-clock time per run (ms)',
  memory_bytes: 'Memory per run (bytes)',
  output_bytes: 'Log output per run (bytes)',
} as const;
