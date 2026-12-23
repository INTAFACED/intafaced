import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client';
import type { CampaignDefinitionInput, CampaignReferral } from '@intafaced/contracts/campaigns-catalogue';
import { CAMPAIGNS_REFERRAL_EARNINGS } from '@intafaced/contracts/campaigns-referral-earnings-procedures';
import { CampaignService } from './campaigns.js';
import { CampaignsError } from './codes.js';
import { ReferralService } from './referrals.js';

const adminUrl = process.env.TEST_DATABASE_URL?.trim();
if (!adminUrl && (process.env.REQUIRE_POSTGRES === '1' || process.env.CI === 'true' || process.env.CI === '1')) {
  throw new Error('TEST_DATABASE_URL is required');
}
const available = await postgresAvailable(adminUrl);
const drizzle = join(dirname(fileURLToPath(import.meta.url)), '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const db: TestDatabase | null =
  available && adminUrl ? await createTestDatabase({ url: adminUrl, service: 'campaigns', migrations }) : null;
afterAll(async () => {
  await db?.drop();
});

const A = 'operator-a';
const B = 'operator-b';
const NOW = new Date('2026-10-24T12:00:00.000Z');
const AT = '2026-10-24T12:00:00.000Z';
const LATER = '2026-10-24T13:00:00.000Z';
let seq = 0;
let released = 0;
let releaseFails = false;
let logged: string[] = [];

const programme = (over: Partial<CampaignReferral> = {}): CampaignReferral => ({
  sides: 'double',
  criteria: { verification: 'basic', asset: 'USDC', depositMin: '50', tradeVolumeMin: '100', windowSeconds: 7 * 86_400 },
  rewards: { referrer: { asset: 'USDC', amount: '10' }, referee: { asset: 'USDC', amount: '5' } },
  ...over,
});

const campaigns = () =>
  new CampaignService({
    sql: db!.sql,
    timeZone: () => 'UTC',
    now: () => NOW,
    participants: { read: async () => null },
    ruleLimits: () => ({ depth: 3, size: 10 }),
  });

const referrals = () =>
  new ReferralService({
    sql: db!.sql,
    markets: { symbolOf: async () => 'BTC/USDC' },
    now: () => NOW,
    release: async () => {
      released += 1;
      if (releaseFails) throw new Error('reward pass down');
    },
    log: (msg) => logged.push(msg),
  });

async function liveReferral(over: { referral?: CampaignReferral; budget?: string; perCustomer?: number } = {}) {
  seq += 1;
  const definition: CampaignDefinitionInput = {
    name: `TEST referral ${seq}`,
    type: 'referral',
    rules: 'TEST rules',
    startsAt: '2026-10-24T11:00:00Z',
    endsAt: '2026-11-24T11:00:00Z',
    participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
    budget: { asset: 'USDC', limit: over.budget ?? '1000' },
    limits: { perCustomer: { count: over.perCustomer ?? 100, periodSeconds: 86_400 }, totalRedemptions: null },
    referral: over.referral ?? programme(),
  };
  const s = campaigns();
  const c = await s.create({ definition, actor: A });
  await s.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
  await s.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
  await s.transition({ id: c.id, action: 'activate', revision: 1, actor: A });
  return c.id;
}

const person = (tag: string) => `${tag}-${seq}-${Math.random().toString(36).slice(2, 8)}`;

async function qualify(r: ReferralService, invitee: string, referrer: string): Promise<boolean> {
  await r.onAttached({ userId: invitee, referrerId: referrer, attachedAt: AT });
  await r.onVerified({ userId: invitee, tier: 'full', eventId: `kyc-${invitee}`, at: LATER });
  await r.onDeposit({ userId: invitee, depositId: `dep-${invitee}`, asset: 'USDC', amount: '100', at: LATER });
  return r.onFill({ userId: invitee, fillId: `fill-${invitee}`, marketId: 'market-1', quoteAmount: '500', at: LATER });
}

async function intentsOf(campaignId: string) {
  return db!.sql<{ reward_key: string; account_id: string; amount: string; state: string; period: string }[]>`
    SELECT reward_key, account_id, amount::text AS amount, state, period FROM campaigns.reward_intents
    WHERE campaign_id = ${campaignId} ORDER BY reward_key`;
}

describe.skipIf(!available)('referral rewards (Postgres)', () => {
  beforeEach(() => {
    released = 0;
    releaseFails = false;
    logged = [];
  });

  // Catches: a qualification that writes no reward, writes it to the wrong account or side, or posts it before the
  // account is read (not held); only a real Postgres run of the event path shows what lands in reward_intents.
  it('a qualifying invitee writes one held reward for each side, under business keys, and wakes the reward pass', async () => {
    const id = await liveReferral();
    const r = referrals();
    const [invitee, referrer] = [person('invitee'), person('referrer')];
    expect(await qualify(r, invitee, referrer)).toBe(true);
    const intents = await intentsOf(id);
    expect(intents.map((i) => [i.reward_key, i.account_id, parseAmount(i.amount), i.state])).toEqual([
      [`referral:${id}:${invitee}:referee`, invitee, parseAmount('5'), 'held'],
      [`referral:${id}:${invitee}:referrer`, referrer, parseAmount('10'), 'held'],
    ]);
    expect(released).toBe(1);

    const mine = CAMPAIGNS_REFERRAL_EARNINGS.output.parse(await r.earnings({ accountId: referrer }));
    expect(mine.earnings).toHaveLength(1);
    expect(mine.earnings[0]).toMatchObject({ side: 'referrer', place: 1, qualifiedCount: 1, tier: null, skipped: null });
    expect(mine.earnings[0]!.reward).toMatchObject({ amount: '10', asset: 'USDC', state: 'held', status: 'on_hold' });
    expect(mine.totals).toEqual([{ status: 'on_hold', asset: 'USDC', amount: '10', count: 1 }]);
    expect(mine.programmes).toEqual([
      {
        programme: { id, name: expect.any(String) },
        qualified: 1,
        tier: null,
        next: null,
        cycle: { count: 100, periodSeconds: 86_400, used: 1 },
      },
    ]);

    const theirs = CAMPAIGNS_REFERRAL_EARNINGS.output.parse(await r.earnings({ accountId: invitee }));
    expect(theirs.earnings.map((e) => [e.side, e.place, e.reward?.amount])).toEqual([['referee', null, '5']]);
    expect(theirs.programmes).toEqual([]);
  });

  // Catches: a redelivered event (the bus redelivers on every crash) that writes a second reward for the same
  // invitee; the event id and business key make it a no-op only if the code keeps them, which no type checks.
  it('a redelivered qualifying event writes nothing more and wakes nothing', async () => {
    const id = await liveReferral();
    const r = referrals();
    const [invitee, referrer] = [person('invitee'), person('referrer')];
    await qualify(r, invitee, referrer);
    released = 0;
    expect(await r.onFill({ userId: invitee, fillId: `fill-${invitee}`, marketId: 'market-1', quoteAmount: '500', at: LATER })).toBe(false);
    expect(await r.onFill({ userId: invitee, fillId: `fill-2-${invitee}`, marketId: 'market-1', quoteAmount: '500', at: LATER })).toBe(
      true,
    );
    expect(await intentsOf(id)).toHaveLength(2);
    expect(released).toBe(0);
  });

  // Catches: a person reading the invitees of somebody else; the list and its count are two separate queries.
  it("shows each referrer their own invitees and nobody else's", async () => {
    await liveReferral();
    const r = referrals();
    const [anna, ben] = [person('anna'), person('ben')];
    expect(await qualify(r, person('invitee-a'), anna)).toBe(true);
    await r.onAttached({ userId: person('invitee-b'), referrerId: ben, attachedAt: LATER });
    const seen = async (referrerId: string) => {
      const { total, invitees } = await r.myInvitees({ referrerId });
      return { total, invitees: invitees.map((i) => [i.attachedAt, i.state]) };
    };
    expect(await seen(anna)).toEqual({ total: 1, invitees: [[AT, 'qualified']] });
    expect(await seen(ben)).toEqual({ total: 1, invitees: [[LATER, 'in_progress']] });
    expect(await seen(person('nobody'))).toEqual({ total: 0, invitees: [] });
  });

  // Catches: a referee paid by a programme that promised only the referrer, money the owner never set aside.
  it('a single-sided programme rewards the referrer only', async () => {
    const id = await liveReferral({
      referral: programme({ sides: 'single', rewards: { referrer: { asset: 'USDC', amount: '10' }, referee: null } }),
    });
    const [invitee, referrer] = [person('invitee'), person('referrer')];
    await qualify(referrals(), invitee, referrer);
    expect((await intentsOf(id)).map((i) => i.account_id)).toEqual([referrer]);
  });

  // Catches: the tier counted before this invitee's qualified is written, or across programmes, so the referrer is
  // paid one tier late or early; the count is a SQL query no unit test runs.
  it('the referrer earns the tier their qualified count has reached', async () => {
    const id = await liveReferral({ referral: programme({ tiers: [{ qualified: 2, reward: { asset: 'USDC', amount: '20' } }] }) });
    const r = referrals();
    const referrer = person('referrer');
    await qualify(r, person('first'), referrer);
    await qualify(r, person('second'), referrer);
    const paid = (await intentsOf(id)).filter((i) => i.account_id === referrer).map((i) => parseAmount(i.amount));
    expect(paid.sort()).toEqual([parseAmount('10'), parseAmount('20')]);
    const mine = await r.earnings({ accountId: referrer });
    expect(mine.earnings.map((e) => [e.place, e.qualifiedCount, e.tier, e.reward?.amount])).toEqual([
      [2, 2, 1, '20'],
      [1, 1, null, '10'],
    ]);
    expect(mine.programmes[0]).toMatchObject({ qualified: 2, tier: 1, next: null });
  });

  // Catches: a referee paid past the budget, or paid the part that fits, or the refusal not kept, so the person sees
  // nothing and no reason; the budget is read from the database under the campaign lock.
  it('a side the budget cannot cover is kept with its refusal, never paid in part', async () => {
    const id = await liveReferral({ budget: '12' });
    const r = referrals();
    const [invitee, referrer] = [person('invitee'), person('referrer')];
    await qualify(r, invitee, referrer);
    expect((await intentsOf(id)).map((i) => i.account_id)).toEqual([referrer]);
    const theirs = await r.earnings({ accountId: invitee });
    expect(theirs.earnings).toEqual([expect.objectContaining({ side: 'referee', reward: null, skipped: 'campaigns.budget_exhausted' })]);
    expect(theirs.totals).toEqual([]);
  });

  // Catches: the per-customer limit not applied to referral rewards, so one referrer drains a programme in a cycle.
  it('the per-customer limit caps the referrer within its cycle', async () => {
    const id = await liveReferral({ perCustomer: 1 });
    const r = referrals();
    const referrer = person('referrer');
    await qualify(r, person('first'), referrer);
    await qualify(r, person('second'), referrer);
    expect((await intentsOf(id)).filter((i) => i.account_id === referrer)).toHaveLength(1);
    const mine = await r.earnings({ accountId: referrer });
    expect(mine.earnings.map((e) => e.skipped)).toEqual(['campaigns.customer_limit_reached', null]);
    expect(mine.programmes[0]!.cycle).toEqual({ count: 1, periodSeconds: 86_400, used: 1 });
  });

  // Catches: (failure branch) rewards written outside the qualifying transaction, so a crash between them leaves an
  // invitee qualified with no reward and no retry; whose money is stranded is the referrer's and the invitee's.
  it('a crash while writing the rewards leaves the invitee unqualified, and the redelivered event pays once', async () => {
    const id = await liveReferral();
    const r = referrals();
    const [invitee, referrer] = [person('invitee'), person('referrer')];
    await db!.sql`ALTER TABLE campaigns.referral_rewards ADD CONSTRAINT referral_rewards_crash_ck CHECK (side <> 'referee') NOT VALID`;
    try {
      await expect(qualify(r, invitee, referrer)).rejects.toThrow();
    } finally {
      await db!.sql`ALTER TABLE campaigns.referral_rewards DROP CONSTRAINT referral_rewards_crash_ck`;
    }
    const [row] = await db!.sql<{ qualified_at: Date | null }[]>`
        SELECT qualified_at FROM campaigns.referral_invitees WHERE invitee_id = ${invitee}`;
    expect(row!.qualified_at).toBeNull();
    expect(await intentsOf(id)).toEqual([]);
    expect(released).toBe(0);
    expect(await r.onFill({ userId: invitee, fillId: `fill-${invitee}`, marketId: 'market-1', quoteAmount: '500', at: LATER })).toBe(true);
    expect(await intentsOf(id)).toHaveLength(2);
  });

  // Catches: (failure branch) a failing reward pass that throws out of the event handler, so the bus redelivers a
  // committed qualification forever; the rewards are already held and wait for the next pass.
  it('a reward pass that fails to start does not fail the event; the rewards wait for the next pass', async () => {
    const id = await liveReferral();
    releaseFails = true;
    expect(await qualify(referrals(), person('invitee'), person('referrer'))).toBe(true);
    expect((await intentsOf(id)).every((i) => i.state === 'held')).toBe(true);
    expect(logged).toEqual(['campaigns.referral.release_failed']);
  });

  // Catches: a tier table saved out of order, in another asset, or with nothing under it, which would pay a referrer
  // less as they bring more people or pay in an asset the budget does not hold.
  it('tiers that fall, change asset, or have no flat reward under them are refused on save', async () => {
    const code = async (referral: CampaignReferral) => {
      seq += 1;
      const err = await campaigns()
        .create({
          definition: { name: `TEST bad tiers ${seq}`, type: 'referral', budget: { asset: 'USDC', limit: '100' }, referral },
          actor: A,
        })
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect(err).toBeInstanceOf(CampaignsError);
      return (err as CampaignsError).code;
    };
    const t = (qualified: number, asset = 'USDC', amount = '20') => ({ qualified, reward: { asset, amount } });
    expect(await code(programme({ tiers: [t(5), t(3)] }))).toBe('campaigns.referral_invalid');
    expect(await code(programme({ tiers: [t(3), t(3)] }))).toBe('campaigns.referral_invalid');
    expect(await code(programme({ tiers: [t(3, 'USDT')] }))).toBe('campaigns.referral_invalid');
    expect(await code(programme({ tiers: [t(3, 'USDC', '0')] }))).toBe('campaigns.referral_invalid');
    expect(await code(programme({ rewards: { referrer: null, referee: { asset: 'USDC', amount: '5' } }, tiers: [t(3)] }))).toBe(
      'campaigns.referral_invalid',
    );
  });

  // Invariant over everything the suite wrote: each qualified invitee has exactly the sides its programme rewards,
  // each a reward or a named refusal; each reward is the intent its key names; no programme is drawn past its budget.
  // Catches: (invariant) any path that qualifies an invitee without recording each side it rewards, links a reward to
  // another account than its intent, or draws a referral programme past its budget, across everything above.
  it('invariant: one outcome per qualified invitee and side, and no programme past its budget', async () => {
    const invitees = await db!.sql<{ invitee_id: string; terms: CampaignReferral; sides: string[] | null }[]>`
        SELECT i.invitee_id, i.terms, array_agg(r.side ORDER BY r.side) FILTER (WHERE r.side IS NOT NULL) AS sides
        FROM campaigns.referral_invitees i LEFT JOIN campaigns.referral_rewards r ON r.invitee_id = i.invitee_id
        WHERE i.qualified_at IS NOT NULL GROUP BY i.invitee_id, i.terms`;
    expect(invitees.length).toBeGreaterThan(0);
    for (const i of invitees) {
      expect(i.sides, i.invitee_id).toEqual(i.terms.sides === 'double' ? ['referee', 'referrer'] : ['referrer']);
    }
    const [orphans] = await db!.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM campaigns.referral_rewards r
        LEFT JOIN campaigns.reward_intents ri ON ri.reward_key = r.reward_key
        WHERE r.reward_key IS NOT NULL AND (ri.reward_key IS NULL OR ri.account_id <> r.account_id)`;
    expect(orphans!.n).toBe(0);
    const over = await db!.sql<{ id: string }[]>`
        SELECT c.id FROM campaigns.campaigns c
        WHERE c.type = 'referral' AND c.budget_limit < (
          SELECT COALESCE(sum(amount), 0) FROM campaigns.reward_intents i
          WHERE i.campaign_id = c.id AND i.state NOT IN ('failed', 'forfeited', 'withheld', 'cancelled'))`;
    expect(over).toEqual([]);
  });
});
