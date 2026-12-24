import type { Sql } from 'postgres';
import { transaction } from '@intafaced/db';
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
}

export function lapseSweepStatusLine(periodSeconds: number | undefined, sweepSeconds: number | undefined): string {
  if (periodSeconds === undefined)
    return 'referral lapse sweep off: IDENTITY_REFERRAL_LAPSE_PERIOD_SECONDS is unset [referral.lapse_period_unset]';
  if (sweepSeconds === undefined) return 'referral lapse sweep off: IDENTITY_REFERRAL_LAPSE_SWEEP_SECONDS is unset';
  return `referral lapse sweep on: period ${periodSeconds}s, every ${sweepSeconds}s`;
}
