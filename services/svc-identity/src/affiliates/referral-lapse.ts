import type { Sql } from 'postgres';
import { z } from 'zod';
import { transaction, type Queryable } from '@intafaced/db';
import { REFERRAL_GRAPH_LOCK_CLASS, REFERRAL_GRAPH_LOCK_OBJ } from './referral-service.js';
import { ReferralError } from './referral-tree.js';

const LAPSE_PERIOD_MAX_SECONDS = 315_360_000;
const LAPSE_SWEEP_MAX_SECONDS = 86_400;

function parseSeconds(name: string, raw: string | undefined, max: number): number | undefined {
  const value = raw?.trim();
  if (!value) return undefined;
  if (!/^[1-9]\d*$/.test(value) || Number(value) > max) {
    throw new Error(`${name} must be whole seconds from 1 to ${max}`);
  }
  return Number(value);
}

export const parseLapsePeriodSeconds = (raw: string | undefined) =>
  parseSeconds('IDENTITY_REFERRAL_LAPSE_PERIOD_SECONDS', raw, LAPSE_PERIOD_MAX_SECONDS);

export const parseLapseSweepSeconds = (raw: string | undefined) =>
  parseSeconds('IDENTITY_REFERRAL_LAPSE_SWEEP_SECONDS', raw, LAPSE_SWEEP_MAX_SECONDS);

export async function attachWindowStart(
  sql: Queryable,
  userId: string,
): Promise<{ start: Date; createdAt: Date; reopenedAt: Date | null; now: Date } | null> {
  const rows = await sql<Array<{ created_at: Date; reopened_at: Date | null; now: Date }>>`
    SELECT u.created_at,
           (SELECT max(l.lapsed_at) FROM referral_lapses l WHERE l.user_id = u.id) AS reopened_at,
           now() AS now
    FROM users u WHERE u.id = ${userId}
  `;
  const row = rows[0];
  if (!row) return null;
  const reopenedAt = row.reopened_at && row.reopened_at > row.created_at ? row.reopened_at : null;
  return { start: reopenedAt ?? row.created_at, createdAt: row.created_at, reopenedAt, now: row.now };
}

export type ReferralLapse = {
  readonly userId: string;
  readonly referrerId: string;
  readonly attributedAt: Date;
  readonly lastActivityAt: Date;
  readonly periodSeconds: number;
  readonly lapsedAt: Date;
};

type LapseRow = {
  user_id: string;
  referrer_id: string;
  attributed_at: Date;
  last_activity_at: Date;
  period_seconds: number;
  lapsed_at: Date;
};

const toLapse = (r: LapseRow): ReferralLapse => ({
  userId: r.user_id,
  referrerId: r.referrer_id,
  attributedAt: r.attributed_at,
  lastActivityAt: r.last_activity_at,
  periodSeconds: r.period_seconds,
  lapsedAt: r.lapsed_at,
});

const LapseRowParsed = z.object({
  user_id: z.string(),
  referrer_id: z.string(),
  attributed_at: z.date(),
  last_activity_at: z.date(),
  period_seconds: z.number(),
  lapsed_at: z.date(),
});
const LapseViewRow = z.object({
  active_since: z.date().nullable(),
  user_id: z.string().nullable(),
});

export type LapseStanding =
  | { readonly state: 'unset' }
  | { readonly state: 'none' }
  | { readonly state: 'active'; readonly periodSeconds: number; readonly lastActivityAt: Date; readonly endsAt: Date };

export class ReferralLapseService {
  constructor(
    private readonly sql: Sql,
    private readonly options: { readonly periodSeconds: number | undefined },
  ) {}

  private period(): number {
    const period = this.options.periodSeconds;
    if (period === undefined) {
      throw new ReferralError(
        'The referral inactivity period is not set by the owner [referral.lapse_period_unset]',
        'referral.lapse_period_unset',
      );
    }
    return period;
  }

  async recordFeeEvent(userId: string): Promise<void> {
    await this.sql`
      INSERT INTO referral_activity (user_id, last_fee_at)
      SELECT id, now() FROM users WHERE id = ${userId}
      ON CONFLICT (user_id) DO UPDATE SET last_fee_at = GREATEST(referral_activity.last_fee_at, EXCLUDED.last_fee_at)
    `;
  }

  async sweep(): Promise<ReferralLapse[]> {
    const period = this.period();
    return transaction(
      this.sql,
      async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(${REFERRAL_GRAPH_LOCK_CLASS}, ${REFERRAL_GRAPH_LOCK_OBJ})`;
        const written = await tx<LapseRow[]>`
          WITH due AS (
            SELECT user_id, referrer_id, attributed_at, last_activity_at FROM (
              SELECT e.user_id, e.referrer_id, e.attributed_at,
                     GREATEST(e.attributed_at, COALESCE(act.last_fee_at, e.attributed_at)) AS last_activity_at
              FROM referral_edges e LEFT JOIN referral_activity act ON act.user_id = e.user_id
            ) d
            WHERE d.last_activity_at + make_interval(secs => ${period}) <= now()
          ),
          ended AS (
            DELETE FROM referral_edges e USING due
            WHERE e.user_id = due.user_id AND e.referrer_id = due.referrer_id AND e.attributed_at = due.attributed_at
            RETURNING e.user_id
          )
          INSERT INTO referral_lapses (user_id, referrer_id, attributed_at, last_activity_at, period_seconds)
          SELECT due.user_id, due.referrer_id, due.attributed_at, due.last_activity_at, ${period}
          FROM due JOIN ended ON ended.user_id = due.user_id
          ON CONFLICT ON CONSTRAINT referral_lapses_edge_uq DO NOTHING
          RETURNING user_id, referrer_id, attributed_at, last_activity_at, period_seconds, lapsed_at
        `;
        const lapsed = written.map(toLapse);
        return lapsed;
      },
      { isolation: 'read committed', maxAttempts: 10 },
    );
  }

  async viewOf(userId: string): Promise<{ readonly standing: LapseStanding; readonly ended: ReferralLapse | null }> {
    const period = this.options.periodSeconds;
    const rows: readonly unknown[] = await this.sql`
        SELECT
          (SELECT GREATEST(e.attributed_at, COALESCE(act.last_fee_at, e.attributed_at))
             FROM referral_edges e LEFT JOIN referral_activity act ON act.user_id = e.user_id
            WHERE e.user_id = ${userId} LIMIT 1) AS active_since,
          l.user_id, l.referrer_id, l.attributed_at, l.last_activity_at, l.period_seconds, l.lapsed_at
        FROM (SELECT 1) AS one
        LEFT JOIN LATERAL (
          SELECT user_id, referrer_id, attributed_at, last_activity_at, period_seconds, lapsed_at
          FROM referral_lapses WHERE user_id = ${userId} ORDER BY lapsed_at DESC LIMIT 1
        ) l ON true
      `;
    const row = rows[0];
    const view = LapseViewRow.parse(row);
    const since = view.active_since;
    const ended = view.user_id === null ? null : toLapse(LapseRowParsed.parse(row));
    const standing: LapseStanding =
      since === null
        ? { state: 'none' }
        : period === undefined
          ? { state: 'unset' }
          : { state: 'active', periodSeconds: period, lastActivityAt: since, endsAt: new Date(since.getTime() + period * 1000) };
    return { standing, ended };
  }

  async standingOf(userId: string): Promise<LapseStanding> {
    return (await this.viewOf(userId)).standing;
  }

  async latestOf(userId: string): Promise<ReferralLapse | null> {
    return (await this.viewOf(userId)).ended;
  }

  async log(limit: number): Promise<ReferralLapse[]> {
    const rows = await this.sql<LapseRow[]>`
      SELECT user_id, referrer_id, attributed_at, last_activity_at, period_seconds, lapsed_at
      FROM referral_lapses ORDER BY lapsed_at DESC LIMIT ${limit}
    `;
    return rows.map(toLapse);
  }
}

export function lapseSweepStatusLine(periodSeconds: number | undefined, sweepSeconds: number | undefined): string {
  if (periodSeconds === undefined)
    return 'referral lapse sweep off: IDENTITY_REFERRAL_LAPSE_PERIOD_SECONDS is unset [referral.lapse_period_unset]';
  if (sweepSeconds === undefined) return 'referral lapse sweep off: IDENTITY_REFERRAL_LAPSE_SWEEP_SECONDS is unset';
  return `referral lapse sweep on: period ${periodSeconds}s, every ${sweepSeconds}s`;
}
