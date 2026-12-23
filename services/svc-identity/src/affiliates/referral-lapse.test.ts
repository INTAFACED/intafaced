import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql } from '@intafaced/db';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { ReferralLapseService } from './referral-lapse.js';
import { ReferralService } from './referral-service.js';

const FRIEND = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const REFERRER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const INVITEE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const DAY = 86_400;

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
  async function attachAged(userId: string, referrerId: string, ageSeconds: number) {
    await referral.attribute({ userId, referrerId });
    await db.sql`UPDATE referral_edges SET attributed_at = attributed_at - make_interval(secs => ${ageSeconds}) WHERE user_id = ${userId}`;
  }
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

  it('past the period with no fee event: two sweeps end it once, record one event, and nobody above earns any more', async () => {
    await attachAged(FRIEND, REFERRER, 31 * DAY);
    await feeEvent(FRIEND, 40 * DAY);
    await storedAccrual(FRIEND, REFERRER, 40 * DAY, 'fee:before-attach');
    const stored = await db.sql`SELECT * FROM affiliate_commission_accruals ORDER BY fee_event_id`;

    const first = await lapse().sweep();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ userId: FRIEND, referrerId: REFERRER, periodSeconds: 30 * DAY });
    expect(first[0]!.lastActivityAt.getTime()).toBe(first[0]!.attributedAt.getTime());
    expect(await lapse().sweep()).toEqual([]);

    expect(await edgeOf(FRIEND)).toBeNull();
    expect(await lapseRows()).toHaveLength(1);
    expect(await referral.ancestorsOf(FRIEND)).toEqual([]);
    expect(await db.sql`SELECT * FROM affiliate_commission_accruals ORDER BY fee_event_id`).toEqual(stored);
    expect(await lapse().latestOf(FRIEND)).toMatchObject({ userId: FRIEND, referrerId: REFERRER });
    expect(await lapse().standingOf(FRIEND)).toEqual({ state: 'none' });
  });

  it('the standing and the latest ended relationship come from one statement, so a sweep between reads cannot tear them (#12040)', async () => {
    await attachAged(FRIEND, REFERRER, 31 * DAY);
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
    const [dbNow] = await db.sql<Array<{ now: Date }>>`SELECT now() AS now`;
    expect(Math.abs(standing.endsAt.getTime() - (dbNow!.now.getTime() + 20 * DAY * 1000))).toBeLessThan(60_000);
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

  it('two sweeps at once end the relationship once', async () => {
    await attachAged(FRIEND, REFERRER, 31 * DAY);
    const [a, b] = await Promise.all([lapse().sweep(), lapse().sweep()]);
    expect(a.length + b.length).toBe(1);
    expect(await lapseRows()).toHaveLength(1);
  });
}
