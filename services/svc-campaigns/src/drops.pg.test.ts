import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { partial } from '@intafaced/service-kit/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { CampaignDefinitionInput } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignService } from './campaigns.js';
import { CampaignsError } from './codes.js';
import { DropService } from './drops.js';
import type { PayoutSaga } from './payouts.js';
import { WatchService } from './watch.js';

const adminUrl = process.env.TEST_DATABASE_URL?.trim();
if (!adminUrl && (process.env.REQUIRE_POSTGRES === '1' || process.env.CI === 'true' || process.env.CI === '1')) {
  throw new Error('TEST_DATABASE_URL is required');
}
const available = adminUrl ? await postgresAvailable(adminUrl) : false;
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
const NOW = new Date('2040-01-01T00:00:00.000Z');
const HOUR = 3_600_000;
const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR).toISOString();
const person = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

const participants = {
  read: async (userId: string) => ({
    userId,
    accountType: 'individual' as const,
    region: 'DE',
    status: 'active' as const,
    kycTier: 'basic' as const,
  }),
};
const campaigns = () => new CampaignService({ sql: db!.sql, timeZone: () => 'UTC', participants, now: () => NOW });

async function live(over: Partial<CampaignDefinitionInput>) {
  const s = campaigns();
  const c = await s.create({
    definition: {
      name: 'TEST campaign',
      type: 'drop',
      rules: 'TEST rules',
      startsAt: at(-1),
      endsAt: at(720),
      participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
      budget: { asset: 'USDT', limit: '1000' },
      limits: { perCustomer: { count: 100, periodSeconds: 86_400 }, totalRedemptions: null },
      reward: { asset: 'USDT', amount: '10' },
      ...over,
    },
    actor: A,
  });
  await s.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
  await s.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
  return s.transition({ id: c.id, action: 'activate', revision: 1, actor: A });
}

async function code(p: Promise<unknown>): Promise<string> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(CampaignsError);
  return (err as CampaignsError).code;
}

async function openDrop(count: string, over: Partial<CampaignDefinitionInput> = {}) {
  const campaign = await live(over);
  const saga = partial<PayoutSaga>({ attempt: async () => false });
  const drops = new DropService({ sql: db!.sql, tgeSchedule: () => null, saga, campaigns: campaigns(), now: () => NOW });
  const drop = await drops.createDrop({ title: 'TEST drop', count, opensAt: at(-1), campaignId: campaign.id, actor: A });
  await drops.publishDrop({ id: drop.id, actor: B });
  const claim = (n: number) => drops.claim({ dropId: drop.id, accountId: person(n) });
  const owed = async () =>
    (
      await db!.sql<Array<{ account_id: string; amount: string }>>`
        SELECT account_id, amount::text AS amount FROM campaigns.reward_intents ORDER BY account_id`
    ).map((r) => `${r.account_id.slice(-2)}:${Number(r.amount)}`);
  const remaining = async () =>
    (await db!.sql<Array<{ remaining: number }>>`SELECT remaining FROM campaigns.drops WHERE id = ${drop.id}`)[0]!.remaining;
  return { claim, owed, remaining };
}

if (!db) {
  describe.skip('drops and code batches (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  beforeEach(async () => {
    await db.truncateAll();
  });

  describe('a drop with value', () => {
    // Catches: one operator making and publishing a drop that pays money; the other second-person tests run other code.
    it('is published only by a second person', async () => {
      const campaign = await live({});
      const drops = new DropService({
        sql: db.sql,
        tgeSchedule: () => null,
        saga: partial<PayoutSaga>({}),
        campaigns: campaigns(),
        now: () => NOW,
      });
      const drop = await drops.createDrop({ title: 'TEST drop', count: '3', opensAt: at(-1), campaignId: campaign.id, actor: A });
      expect(await code(drops.publishDrop({ id: drop.id, actor: A }))).toBe('campaigns.second_person_required');
      expect(await db.sql`SELECT status FROM campaigns.drops`).toEqual([{ status: 'draft' }]);
      expect((await drops.publishDrop({ id: drop.id, actor: B })).status).toBe('published');
    });

    // Catches: more rewards owed than the drop holds, or two for one person, when claims arrive together; no other kept test claims a drop.
    it('people who claim at the same moment never get more than the drop holds, and nobody gets two', async () => {
      const { claim, owed, remaining } = await openDrop('3');
      const all = await Promise.allSettled([1, 2, 3, 4, 5, 1, 2, 3, 4, 5].map(claim));
      const lost = all.flatMap((r) => (r.status === 'rejected' ? [(r.reason as CampaignsError).code] : []));
      expect(new Set(lost)).toEqual(new Set(['drop.sold_out']));
      const paid = await owed();
      expect(paid).toHaveLength(3);
      expect(new Set(paid).size).toBe(3);
      expect(paid.every((p) => p.endsWith(':10'))).toBe(true);
      expect(await remaining()).toBe(0);
    });

    // Catches: a repeated claim that owes a second reward or takes a second place.
    it('the same person claiming again gets the first claim back, sold out or not', async () => {
      const { claim, owed, remaining } = await openDrop('1');
      const first = await claim(1);
      const again = await claim(1);
      expect([first.created, again.created]).toEqual([true, false]);
      expect(again.claim.claimKey).toBe(first.claim.claimKey);
      expect(await code(claim(2))).toBe('drop.sold_out');
      expect(await owed()).toEqual(['01:10']);
      expect(await remaining()).toBe(0);
    });

    // Catches: a claim past the campaign's budget being owed, or a refused claim still using up a place.
    it('stops at the budget, and a refused claim takes no place', async () => {
      const { claim, owed, remaining } = await openDrop('5', { budget: { asset: 'USDT', limit: '15' } });
      await claim(1);
      expect(await code(claim(2))).toBe('campaigns.budget_exhausted');
      expect(await owed()).toEqual(['01:10']);
      expect(await remaining()).toBe(4);
    });
  });

  describe('a batch of voucher codes', () => {
    const watch = (codeBatchMax: number | null) =>
      new WatchService({
        sql: db.sql,
        campaigns: campaigns(),
        limits: () => ({ codeBatchMax, exportLinkSeconds: null, alerts: {} as never }),
        now: () => NOW,
      });
    const rows = async () => db.sql<Array<Record<string, unknown>>>`SELECT * FROM campaigns.vouchers ORDER BY id`;

    // Catches: codes worth money made past the limit, or made while no limit is set; vouchers.pg.test.ts only claims and redeems.
    it('refuses while the limit is blank and over the limit, and stores nothing', async () => {
      const campaign = await live({ type: 'voucher', vouchers: { claimBy: at(24), useBy: at(48) } });
      const make = (max: number | null, count: number) =>
        watch(max).generate({ campaignId: campaign.id, reference: `TEST ${max}-${count}`, count, actor: A });
      expect(await code(make(null, 1))).toBe('campaigns.code_batch_limit_unset');
      expect(await code(make(2, 3))).toBe('campaigns.code_batch_limit_exceeded');
      const file = { campaignId: campaign.id, reference: 'TEST file', codes: ['TESTCODE1', 'TESTCODE2', 'TESTCODE3'], actor: A };
      expect(await code(watch(null).importCodes(file))).toBe('campaigns.code_batch_limit_unset');
      expect(await code(watch(2).importCodes(file))).toBe('campaigns.code_batch_limit_exceeded');
      expect(await rows()).toHaveLength(0);
    });

    // Catches: a plain code stored, or handed out on a second read: anyone who can read the table could then spend it.
    it('hands the plain codes out once and keeps only their hash and last four', async () => {
      const campaign = await live({ type: 'voucher', vouchers: { claimBy: at(24), useBy: at(48) } });
      const input = { campaignId: campaign.id, reference: 'TEST batch', count: 3, actor: A };
      const first = await watch(3).generate(input);
      expect(new Set(first.codes).size).toBe(3);
      const again = await watch(3).generate(input);
      expect([again.created, again.codes]).toEqual([false, null]);
      const stored = await rows();
      expect(stored).toHaveLength(3);
      expect(stored.every((r) => r.code === null && typeof r.code_hash === 'string')).toBe(true);
      const kept = JSON.stringify([
        stored,
        await db.sql`SELECT * FROM campaigns.audit_log`,
        await db.sql`SELECT * FROM campaigns.code_batches`,
      ]);
      for (const plain of first.codes!) expect(kept).not.toContain(plain);
    });
  });
}
