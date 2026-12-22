import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { MemoryLedger } from '@intafaced/ledger-client';
import { afterAll, describe, expect, it } from 'vitest';
import type { CampaignParticipant } from '@intafaced/contracts';
import { CampaignService } from './campaigns.js';
import { DropService } from './drops.js';
import { campaignsLedgerOver } from './ledger-client.js';
import { PayoutSaga } from './payouts.js';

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

const participants = {
  read: async (userId: string): Promise<CampaignParticipant> => ({
    userId,
    accountType: 'individual',
    region: 'DE',
    status: 'active',
    kycTier: 'basic',
  }),
};
const PEOPLE = [1, 2, 3, 4].map((n) => `00000000-0000-4000-8000-00000000000${n}`);

describe.skipIf(!db)('a drop with value (Postgres)', () => {
  // Catches: more rewards than the drop holds, or two rewards for one person, when claims arrive together.
  it('gives each claim to one person once and stops at its count, with claims at the same moment', async () => {
    const sql = db!.sql;
    const now = () => new Date('2040-01-01T00:00:00.000Z');
    const campaigns = new CampaignService({ sql, timeZone: () => 'UTC', participants, now });
    const { id: campaignId } = await campaigns.create({
      definition: {
        name: 'TEST drop',
        type: 'drop',
        rules: 'TEST rules',
        startsAt: '2039-12-01T00:00:00.000Z',
        endsAt: '2040-02-01T00:00:00.000Z',
        participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
        budget: { asset: 'USDC', limit: '100' },
        limits: { perCustomer: { count: 10, periodSeconds: 86_400 }, totalRedemptions: null },
        reward: { asset: 'USDC', amount: '2' },
      },
      actor: 'operator-a',
    });
    await campaigns.transition({ id: campaignId, action: 'submit', revision: 1, actor: 'operator-a' });
    await campaigns.transition({ id: campaignId, action: 'approve', revision: 1, actor: 'operator-b' });
    await campaigns.transition({ id: campaignId, action: 'activate', revision: 1, actor: 'operator-a' });
    const drops = new DropService({
      sql,
      now,
      campaigns,
      tgeSchedule: () => null,
      saga: new PayoutSaga({ sql, ledger: campaignsLedgerOver(new MemoryLedger()), reconcileAfterSeconds: 1 }),
    });
    const drop = await drops.createDrop({
      title: 'TEST drop',
      count: '2',
      opensAt: '2039-12-31T00:00:00.000Z',
      campaignId,
      actor: 'operator-a',
    });
    await drops.publishDrop({ id: drop.id, actor: 'operator-b' });

    const claim = (accountId: string) => drops.claim({ dropId: drop.id, accountId });
    const tries = await Promise.allSettled([...PEOPLE, ...PEOPLE].map(claim));
    const created = tries.flatMap((t) => (t.status === 'fulfilled' && t.value.created ? [t.value.claim.claimKey] : []));
    expect(new Set(created).size).toBe(2);
    expect(created).toHaveLength(2);
    for (const t of tries) if (t.status === 'rejected') expect(t.reason).toMatchObject({ code: 'drop.sold_out' });

    const rewards = await sql<{ account_id: string; reward_key: string; amount: string }[]>`
      SELECT account_id, reward_key, trim_scale(amount)::text AS amount FROM campaigns.reward_intents WHERE campaign_id = ${campaignId}`;
    expect(rewards.map((r) => r.reward_key).sort()).toEqual([...created].sort());
    expect(rewards.map((r) => r.amount)).toEqual(['2', '2']);
    expect((await claim(rewards[0]!.account_id)).created).toBe(false);
    expect(await sql`SELECT 1 FROM campaigns.reward_intents WHERE campaign_id = ${campaignId}`).toHaveLength(2);
    expect((await sql<{ remaining: number }[]>`SELECT remaining FROM campaigns.drops WHERE id = ${drop.id}`)[0]?.remaining).toBe(0);
  });
});
