import type { Sql } from 'postgres';
import type { TestAgeSubject } from '@intafaced/service-kit';

const iso = (v: Date | string | null): string | null => (v === null ? null : new Date(v).toISOString());

export function ageReward(sql: Sql): TestAgeSubject {
  return async (id, ms) => {
    const back = ms / 1000;
    const rows = await sql<{ state: string; hold_until: Date | null; locked_at: Date | null; lock_until: Date | null }[]>`
      UPDATE campaigns.reward_intents
      SET created_at = created_at - make_interval(secs => ${back}),
          updated_at = updated_at - make_interval(secs => ${back}),
          last_attempt_at = last_attempt_at - make_interval(secs => ${back}),
          posted_at = posted_at - make_interval(secs => ${back}),
          owed_at = owed_at - make_interval(secs => ${back}),
          hold_until = hold_until - make_interval(secs => ${back}),
          locked_at = locked_at - make_interval(secs => ${back}),
          lock_until = lock_until - make_interval(secs => ${back})
      WHERE reward_key = ${id} AND state IN ('held', 'owed', 'locked')
      RETURNING state, hold_until, locked_at, lock_until
    `;
    const row = rows[0];
    if (!row) return null;
    return { state: row.state, holdUntil: iso(row.hold_until), lockedAt: iso(row.locked_at), lockUntil: iso(row.lock_until) };
  };
}

export function ageDistributionRun(sql: Sql): TestAgeSubject {
  return async (id, ms) => {
    const rows = await sql<{ state: string; started_at: Date }[]>`
      UPDATE campaigns.distribution_runs SET started_at = started_at - make_interval(secs => ${ms / 1000})
      WHERE campaign_id = ${id} AND state = 'reading'
      RETURNING state, started_at`;
    const row = rows[0];
    return row ? { state: row.state, startedAt: iso(row.started_at) } : null;
  };
}
