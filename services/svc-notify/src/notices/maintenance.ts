import type { NoticeRow } from './board.js';

const MAINTENANCE_STATES = ['scheduled', 'in_progress', 'verifying', 'completed', 'cancelled'] as const;
export type MaintenanceState = (typeof MAINTENANCE_STATES)[number];

const MAINTENANCE_MOVES = ['verifying', 'completed', 'cancelled'] as const;
export type MaintenanceMoveState = (typeof MAINTENANCE_MOVES)[number];

export type MaintenanceTarget = MaintenanceMoveState | 'in_progress';

const REMINDER_LEASE_MS = 120_000;
export const MAINTENANCE_SWEEP_INTERVAL_MS = 15_000;
const REMINDERS_PER_SWEEP = 50;
const SWEEP_WINDOWS_MAX = 500;

export type MaintenanceCode =
  | 'status.maintenance_illegal_move'
  | 'status.maintenance_reopen_refused'
  | 'status.maintenance_unknown'
  | 'status.maintenance_reason_unset';

export class MaintenanceError extends Error {
  constructor(readonly code: MaintenanceCode) {
    super(code);
    this.name = 'MaintenanceError';
  }
}

export type MaintenanceMove = {
  readonly noticeId: string;
  readonly state: MaintenanceMoveState;
  readonly movedBy: string;
  readonly reason: string;
  readonly movedAt: Date;
};

export type ReminderRow = {
  readonly noticeId: string;
  readonly offsetMinutes: number;
  readonly dueAt: Date;
  readonly sentAt: Date | null;
  readonly skipped: 'published_late' | 'in_progress' | 'verifying' | 'completed' | 'cancelled' | null;
};

export interface MaintenanceStore {
  moves(noticeId: string): Promise<readonly MaintenanceMove[]>;
  movesOf(noticeIds: readonly string[]): Promise<readonly MaintenanceMove[]>;
  closedAmong(noticeIds: readonly string[]): Promise<ReadonlySet<string>>;
  applyMove(
    move: MaintenanceMove,
    allowed: (moves: readonly MaintenanceMove[]) => MaintenanceCode | 'replay' | null,
  ): Promise<readonly MaintenanceMove[] | MaintenanceCode>;
  schedule(noticeId: string, reminders: readonly { offsetMinutes: number; dueAt: Date; skipped: 'published_late' | null }[]): Promise<void>;
  remindersOf(noticeIds: readonly string[]): Promise<readonly ReminderRow[]>;
  claimDue(at: Date, until: Date, limit: number): Promise<readonly ReminderRow[]>;
  settle(
    noticeId: string,
    offsetMinutes: number,
    outcome: { sentAt: Date } | { skipped: NonNullable<ReminderRow['skipped']> },
  ): Promise<void>;
}

export function maintenanceState(
  row: Pick<NoticeRow, 'startsAt'>,
  moves: readonly Pick<MaintenanceMove, 'state'>[],
  at: Date,
): MaintenanceState {
  const done = new Set(moves.map((m) => m.state));
  if (done.has('cancelled')) return 'cancelled';
  if (done.has('completed')) return 'completed';
  if (done.has('verifying')) return 'verifying';
  return row.startsAt && row.startsAt.getTime() > at.getTime() ? 'scheduled' : 'in_progress';
}

export function moveVerdict(from: MaintenanceState, to: MaintenanceTarget): MaintenanceCode | 'replay' | null {
  if (to === from) return 'replay';
  if (from === 'completed' || from === 'cancelled') return 'status.maintenance_reopen_refused';
  if (to === 'verifying') return from === 'in_progress' ? null : 'status.maintenance_illegal_move';
  if (to === 'completed') return from === 'verifying' ? null : 'status.maintenance_illegal_move';
  if (to === 'cancelled') return from === 'scheduled' || from === 'in_progress' ? null : 'status.maintenance_illegal_move';
  return 'status.maintenance_illegal_move';
}

export type MaintenanceWindow = {
  readonly notice: NoticeRow;
  readonly state: MaintenanceState | null;
  readonly moves: readonly MaintenanceMove[];
  readonly reminders: readonly ReminderRow[];
};

export type MaintenanceDeps = {
  readonly store: MaintenanceStore;
  readonly notice: (id: string) => Promise<NoticeRow | null>;
  readonly upcoming: (at: Date, limit: number) => Promise<readonly NoticeRow[]>;
  readonly remind: (notice: NoticeRow, offsetMinutes: number) => Promise<{ undelivered: number }>;
  readonly now?: () => Date;
};

export class MaintenanceLifecycle {
  private readonly now: () => Date;
  constructor(private readonly deps: MaintenanceDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async windows(notices: readonly NoticeRow[]): Promise<readonly MaintenanceWindow[]> {
    const ids = notices.map((n) => n.id);
    const [moves, reminders] = await Promise.all([this.deps.store.movesOf(ids), this.deps.store.remindersOf(ids)]);
    const at = this.now();
    return notices.map((notice) => {
      const own = moves.filter((m) => m.noticeId === notice.id);
      return {
        notice,
        state: notice.status === 'published' ? maintenanceState(notice, own, at) : null,
        moves: own,
        reminders: reminders.filter((r) => r.noticeId === notice.id).sort((a, b) => b.offsetMinutes - a.offsetMinutes),
      };
    });
  }

  async move(by: string, input: { id: string; to: MaintenanceTarget; reason: string }): Promise<MaintenanceWindow> {
    const reason = input.reason.trim();
    if (reason === '' || reason.length > 500) throw new MaintenanceError('status.maintenance_reason_unset');
    const notice = await this.deps.notice(input.id);
    if (!notice || notice.status !== 'published') throw new MaintenanceError('status.maintenance_unknown');
    const at = this.now();
    if (input.to !== 'in_progress') {
      const stored = await this.deps.store.applyMove({ noticeId: notice.id, state: input.to, movedBy: by, reason, movedAt: at }, (moves) =>
        moveVerdict(maintenanceState(notice, moves, at), input.to),
      );
      if (typeof stored === 'string') throw new MaintenanceError(stored);
    } else {
      const verdict = moveVerdict(maintenanceState(notice, await this.deps.store.moves(notice.id), at), 'in_progress');
      if (verdict !== 'replay') throw new MaintenanceError(verdict ?? 'status.maintenance_illegal_move');
    }
    return (await this.windows([notice]))[0]!;
  }

  async sweep(): Promise<{ sent: number; skipped: number; retrying: number }> {
    const upcoming = await this.deps.upcoming(this.now(), SWEEP_WINDOWS_MAX);
    const made = await this.deps.store.remindersOf(upcoming.map((n) => n.id));
    for (const notice of upcoming) {
      if (!notice.startsAt) continue;
      const start = notice.startsAt.getTime();
      const published = notice.publishedAt?.getTime() ?? 0;
      const missing = (notice.reminderOffsets ?? []).filter(
        (offset) => !made.some((r) => r.noticeId === notice.id && r.offsetMinutes === offset),
      );
      if (missing.length === 0) continue;
      await this.deps.store.schedule(
        notice.id,
        missing.map((offsetMinutes) => {
          const dueAt = new Date(start - offsetMinutes * 60_000);
          return { offsetMinutes, dueAt, skipped: dueAt.getTime() <= published ? ('published_late' as const) : null };
        }),
      );
    }
    const at = this.now();
    let sent = 0;
    let skipped = 0;
    let retrying = 0;
    for (const reminder of await this.deps.store.claimDue(at, new Date(at.getTime() + REMINDER_LEASE_MS), REMINDERS_PER_SWEEP)) {
      const notice = await this.deps.notice(reminder.noticeId);
      if (!notice) continue;
      const state = maintenanceState(notice, await this.deps.store.moves(notice.id), this.now());
      if (state !== 'scheduled') {
        await this.deps.store.settle(notice.id, reminder.offsetMinutes, { skipped: state });
        skipped += 1;
        continue;
      }
      const { undelivered } = await this.deps.remind(notice, reminder.offsetMinutes);
      if (undelivered > 0) {
        retrying += 1;
        continue;
      }
      await this.deps.store.settle(notice.id, reminder.offsetMinutes, { sentAt: this.now() });
      sent += 1;
    }
    return { sent, skipped, retrying };
  }
}
