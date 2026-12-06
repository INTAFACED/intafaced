import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { ReferralLapseService, attachWindowStart, lapseSweepStatusLine, parseLapsePeriodSeconds } from './referral-lapse.js';
import { ReferralService } from './referral-service.js';

// CM-referral-01 RF-4 (J-campaigns-05 #7): a relationship ends after the owner's inactivity period, once.

const FRIEND = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const REFERRER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const INVITEE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const DAY = 86_400;

describe('lapse owner values', () => {
  it('a blank period stays blank, a malformed one stops the service, and the status line names what is off', () => {
    expect(parseLapsePeriodSeconds(undefined)).toBeUndefined();
    expect(parseLapsePeriodSeconds('  ')).toBeUndefined();
    expect(parseLapsePeriodSeconds('7776000')).toBe(7_776_000);
    for (const bad of ['0', '-1', '1.5', '90d', '999999999999']) expect(() => parseLapsePeriodSeconds(bad)).toThrow();
    expect(lapseSweepStatusLine(undefined, 60)).toContain('referral.lapse_period_unset');
    expect(lapseSweepStatusLine(600, undefined)).toContain('IDENTITY_REFERRAL_LAPSE_SWEEP_SECONDS is unset');
    expect(lapseSweepStatusLine(600, 60)).toBe('referral lapse sweep on: period 600s, every 60s');
  });
});

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('referral lapse SQL (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db = await createTestDb({
    service: 'identity',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const referral = new ReferralService(db.sql);
  const lapse = (periodSeconds: number | 'blank' = 30 * DAY) =>
    new ReferralLapseService(db.sql, { periodSeconds: periodSeconds === 'blank' ? undefined : periodSeconds });

  async function seedUser(id: string, handle: string, ageSeconds: number) {
    await db.sql`
      INSERT INTO users (id, handle, email, password_hash, status, created_at)
      VALUES (${id}, ${handle}, ${handle + '@example.com'}, 'x', 'active', now() - make_interval(secs => ${ageSeconds}))
    `;
  }
  /** Attaches at sign-up (no window), then moves the attach back by `ageSeconds`. */
  async function attachAged(userId: string, referrerId: string, ageSeconds: number) {
    await referral.attribute({ userId, referrerId });
    await db.sql`UPDATE referral_edges SET attributed_at = attributed_at - make_interval(secs => ${ageSeconds}) WHERE user_id = ${userId}`;
  }
  /** A fee event reached identity `ageSeconds` ago (the producer door stamps it now; the test moves it back). */
  async function feeEvent(payerId: string, ageSeconds: number) {
    await lapse().recordFeeEvent(payerId);
    await db.sql`UPDATE referral_activity SET last_fee_at = now() - make_interval(secs => ${ageSeconds}) WHERE user_id = ${payerId}`;
  }
  async function storedAccrual(payerId: string, beneficiaryId: string, ageSeconds: number, id: string) {
    await db.sql`
      INSERT INTO affiliate_commission_accruals
        (fee_event_id, beneficiary_id, payer_id, hop, rate, fee_amount, commission_amount, asset, accrued_at, source_module)
      VALUES (${id}, ${beneficiaryId}, ${payerId}, 0, '0.2', '10', '2', 'USDT', now() - make_interval(secs => ${ageSeconds}), 'trade')
    `;
  }
  const edgeOf = async (userId: string) => (await db.sql`SELECT referrer_id FROM referral_edges WHERE user_id = ${userId}`)[0] ?? null;
  const lapseRows = async () => db.sql`SELECT * FROM referral_lapses ORDER BY lapsed_at`;

  beforeEach(async () => {
    await db.truncateAll();
    await seedUser(FRIEND, 'friend', 200 * DAY);
    await seedUser(REFERRER, 'referrer', 400 * DAY);
    await seedUser(OTHER, 'other', 400 * DAY);
    await seedUser(INVITEE, 'invitee', 100 * DAY);
  });

  afterAll(async () => {
    await db.drop();
  });

  it('a blank period refuses the sweep by name and ends nothing', async () => {
    await attachAged(FRIEND, REFERRER, 365 * DAY);
    await expect(lapse('blank').sweep()).rejects.toMatchObject({ code: 'referral.lapse_period_unset' });
    expect(await edgeOf(FRIEND)).toMatchObject({ referrer_id: REFERRER });
    expect(await lapse('blank').standingOf(FRIEND)).toEqual({ state: 'unset' });
    expect(await lapseRows()).toHaveLength(0);
  });

  it('past the period with no fee event: two sweeps end it once, record one event, and nobody above earns any more', async () => {
    await attachAged(FRIEND, REFERRER, 31 * DAY);
    await feeEvent(FRIEND, 40 * DAY);
    await storedAccrual(FRIEND, REFERRER, 40 * DAY, 'fee:before-attach');
    const stored = await db.sql`SELECT * FROM affiliate_commission_accruals ORDER BY fee_event_id`;

    const first = await lapse().sweep();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ userId: FRIEND, referrerId: REFERRER, periodSeconds: 30 * DAY });
    // No fee event after the attach: activity counts from the attach.
    expect(first[0]!.lastActivityAt.getTime()).toBe(first[0]!.attributedAt.getTime());
    expect(await lapse().sweep()).toEqual([]);

    expect(await edgeOf(FRIEND)).toBeNull();
    expect(await lapseRows()).toHaveLength(1);
    expect(await referral.ancestorsOf(FRIEND)).toEqual([]);
    // Stored accruals are left exactly as they were.
    expect(await db.sql`SELECT * FROM affiliate_commission_accruals ORDER BY fee_event_id`).toEqual(stored);
    expect(await lapse().latestOf(FRIEND)).toMatchObject({ userId: FRIEND, referrerId: REFERRER });
    expect(await lapse().standingOf(FRIEND)).toEqual({ state: 'none' });
  });

  it('the standing and the latest ended relationship come from one statement, so a sweep between reads cannot tear them (#12040)', async () => {
    await attachAged(FRIEND, REFERRER, 31 * DAY);
    // Count the statements the read sends, and commit the sweep right after the first one returns: with two reads the
    // second would see the ended row beside the first's active standing (J-campaigns-05 #7's red on main).
    let statements = 0;
    const between = new Proxy(db.sql, {
      apply: (target, self, args: Parameters<typeof db.sql>) => {
        statements += 1;
        return Reflect.apply(target, self, args).then(async (rows: unknown) => {
          if (statements === 1) expect(await lapse().sweep()).toHaveLength(1);
          return rows;
        });
      },
    });
    const racing = new ReferralLapseService(between, { periodSeconds: 30 * DAY });

    const before = await racing.viewOf(FRIEND);
    expect(before.standing.state).toBe('active');
    expect(before.ended).toBeNull();
    expect(statements).toBe(1);
    // The sweep committed after the one read: the next read sees it whole.
    const after = await lapse().viewOf(FRIEND);
    expect(after.standing).toEqual({ state: 'none' });
    expect(after.ended).toMatchObject({ userId: FRIEND, referrerId: REFERRER, periodSeconds: 30 * DAY });
  });

  it('a fee event inside the period keeps the relationship and moves its end date', async () => {
    await attachAged(FRIEND, REFERRER, 300 * DAY);
    await feeEvent(FRIEND, 10 * DAY);
    expect(await lapse().sweep()).toEqual([]);
    expect(await edgeOf(FRIEND)).toMatchObject({ referrer_id: REFERRER });
    const standing = await lapse().standingOf(FRIEND);
    expect(standing.state).toBe('active');
    if (standing.state !== 'active') return;
    expect(standing.endsAt.getTime() - standing.lastActivityAt.getTime()).toBe(30 * DAY * 1000);
    expect(Math.abs(standing.endsAt.getTime() - (Date.now() + 20 * DAY * 1000))).toBeLessThan(60_000);
    // A shorter period ends it.
    expect(await lapse(5 * DAY).sweep()).toHaveLength(1);
  });

  it("only the inactive person's own edge ends; the people they invited keep them as referrer", async () => {
    await attachAged(FRIEND, REFERRER, 31 * DAY);
    await attachAged(INVITEE, FRIEND, 31 * DAY);
    await feeEvent(INVITEE, 1 * DAY);
    const ended = await lapse().sweep();
    expect(ended.map((l) => l.userId)).toEqual([FRIEND]);
    expect(await edgeOf(INVITEE)).toMatchObject({ referrer_id: FRIEND });
    expect(await referral.ancestorsOf(INVITEE)).toEqual([FRIEND]);
  });

  it('a fee event counts with the database clock even when it earned nothing; an accrual row alone (a backfill) does not', async () => {
    await attachAged(FRIEND, REFERRER, 31 * DAY);
    // An operator backfill dated in the future is not activity.
    await storedAccrual(FRIEND, REFERRER, -365 * DAY, 'fee:backfill');
    expect((await lapse().standingOf(FRIEND)).state).toBe('active');
    // A fee event that earned no commission (no accrual row) is: it is stamped now, so the relationship stays.
    await lapse().recordFeeEvent(FRIEND);
    expect(await lapse().sweep()).toEqual([]);
    const standing = await lapse().standingOf(FRIEND);
    expect(standing.state === 'active' && Math.abs(standing.lastActivityAt.getTime() - Date.now())).toBeLessThan(60_000);
    // A later event never moves activity back.
    await db.sql`UPDATE referral_activity SET last_fee_at = now() + interval '1 hour' WHERE user_id = ${FRIEND}`;
    await lapse().recordFeeEvent(FRIEND);
    const [row] = await db.sql`SELECT last_fee_at > now() AS ahead FROM referral_activity WHERE user_id = ${FRIEND}`;
    expect(row?.ahead).toBe(true);
    // An unknown account is ignored.
    await lapse().recordFeeEvent('eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee');
    expect(await db.sql`SELECT * FROM referral_activity`).toHaveLength(1);
  });

  it('a person with no referrer reads none, even while the period is blank', async () => {
    expect(await lapse('blank').standingOf(INVITEE)).toEqual({ state: 'none' });
  });

  it('the migration starts every existing relationship clock at deploy: an old edge with no fee on record does not lapse', async () => {
    await attachAged(FRIEND, REFERRER, 365 * DAY);
    // A fee stored long ago says nothing about the fees since, which may have earned nothing and left no trace.
    await storedAccrual(FRIEND, REFERRER, 300 * DAY, 'fee:stored');
    const body = readFileSync(join(drizzleDir, '0076_referral_lapses.sql'), 'utf8');
    await db.sql.unsafe(rewriteSchemaSql(body, 'identity', db.schema));
    expect(await lapse().sweep()).toEqual([]);
    expect(await edgeOf(FRIEND)).toMatchObject({ referrer_id: REFERRER });
    const standing = await lapse().standingOf(FRIEND);
    expect(standing.state === 'active' && Math.abs(standing.lastActivityAt.getTime() - Date.now())).toBeLessThan(60_000);
  });

  it('two sweeps at once end the relationship once', async () => {
    await attachAged(FRIEND, REFERRER, 31 * DAY);
    const [a, b] = await Promise.all([lapse().sweep(), lapse().sweep()]);
    expect(a.length + b.length).toBe(1);
    expect(await lapseRows()).toHaveLength(1);
  });

  it('after a lapse the attach window runs again from the lapse, so a link can attach the person again', async () => {
    await attachAged(FRIEND, REFERRER, 31 * DAY);
    // Before the lapse the window counts from sign-up, long closed.
    expect((await attachWindowStart(db.sql, FRIEND))?.reopenedAt).toBeNull();
    await lapse().sweep();
    const opens = await attachWindowStart(db.sql, FRIEND);
    expect(opens?.reopenedAt).toBeInstanceOf(Date);
    expect(opens?.start.getTime()).toBe(opens?.reopenedAt?.getTime());
    const edge = await referral.attribute({ userId: FRIEND, referrerId: OTHER }, { windowSeconds: 600 });
    expect(edge).toMatchObject({ userId: FRIEND, referrerId: OTHER });
    // The new relationship has its own key: it can lapse later in its own right.
    await db.sql`UPDATE referral_edges SET attributed_at = attributed_at - make_interval(secs => ${31 * DAY}) WHERE user_id = ${FRIEND}`;
    expect(await lapse().sweep()).toHaveLength(1);
    expect(await lapseRows()).toHaveLength(2);
  });

  it('a person who never had a referrer keeps their sign-up window', async () => {
    const opens = await attachWindowStart(db.sql, INVITEE);
    expect(opens?.reopenedAt).toBeNull();
    await expect(referral.attribute({ userId: INVITEE, referrerId: REFERRER }, { windowSeconds: 600 })).rejects.toMatchObject({
      code: 'referral.attach_window_closed',
    });
  });
}
