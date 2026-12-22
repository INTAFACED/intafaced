import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { afterAll, describe, expect, it } from 'vitest';
import type { CampaignParticipant } from '@intafaced/contracts';
import { CampaignService } from './campaigns.js';
import { CompetitionService, type CompetitionFill } from './competitions.js';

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

const ANN = '00000000-0000-4000-8000-0000000000a1';
const BEN = '00000000-0000-4000-8000-0000000000b2';
const participants = {
  read: async (userId: string): Promise<CampaignParticipant> => ({
    userId,
    accountType: 'individual',
    region: 'DE',
    status: 'active',
    kycTier: 'basic',
  }),
};
const fill = (fillId: string, over: Partial<CompetitionFill> = {}): CompetitionFill => ({
  fillId,
  venueAccount: '0xowner',
  symbol: 'BTC-USDC',
  quoteAsset: 'USDC',
  notional: '100',
  builderFee: '0.03',
  filledAt: '2020-06-02T00:00:00.000Z',
  ...over,
});

describe.skipIf(!db)('a trading competition pays its prizes (Postgres)', () => {
  // Catches: a settlement that pays twice, pays a trade twice, or pays while a trader's fills can't be read.
  it('waits for every trader, then writes each prize once even when two settlements run together', async () => {
    const sql = db!.sql;
    let clock = new Date('2020-06-01T00:00:00.000Z');
    const now = () => clock;
    const campaigns = new CampaignService({ sql, timeZone: () => 'UTC', participants, now });
    const { id } = await campaigns.create({
      definition: {
        name: 'TEST competition',
        type: 'competition',
        rules: 'TEST rules',
        startsAt: '2020-05-01T00:00:00.000Z',
        endsAt: '2020-07-01T00:00:00.000Z',
        participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
        budget: { asset: 'USDC', limit: '10' },
        limits: { perCustomer: { count: 10, periodSeconds: 86_400 }, totalRedemptions: null },
        reward: null,
        competition: {
          basis: 'volume',
          volumeAsset: 'USDC',
          threshold: '100',
          seats: 2,
          prizes: [
            { rank: 1, amount: '5' },
            { rank: 2, amount: '3' },
          ],
          milestones: [{ volume: '150', amount: '1' }],
        },
      },
      actor: 'operator-a',
    });
    await campaigns.transition({ id, action: 'submit', revision: 1, actor: 'operator-a' });
    await campaigns.transition({ id, action: 'approve', revision: 1, actor: 'operator-b' });
    await campaigns.transition({ id, action: 'activate', revision: 1, actor: 'operator-a' });
    for (const accountId of [ANN, BEN]) await campaigns.join({ campaignId: id, accountId });
    await sql`UPDATE campaigns.competition_entries SET joined_at = ${clock} WHERE campaign_id = ${id}`;

    const fills = new Map<string, CompetitionFill[] | null>([
      [
        ANN,
        [
          fill('a1'),
          fill('a1'),
          fill('a2'),
          fill('no-fee', { builderFee: '0' }),
          fill('other-asset', { quoteAsset: 'EURC' }),
          fill('late', { filledAt: '2020-07-01T00:00:00.000Z' }),
        ],
      ],
      [BEN, null],
    ]);
    const service = new CompetitionService({
      sql,
      saga: null,
      now,
      fills: {
        ourFills: async (accountId) => {
          const list = fills.get(accountId);
          return list ? { venueId: 'test-venue', asOf: clock.toISOString(), fills: list } : { unread: 'trade.venue.venue_down' };
        },
      },
    });
    const prizes = () => sql<{ account_id: string; period: string; amount: string }[]>`
      SELECT account_id, period, trim_scale(amount)::text AS amount FROM campaigns.reward_intents
      WHERE campaign_id = ${id} ORDER BY account_id, period`;

    clock = new Date('2020-07-01T00:01:00.000Z');
    expect(await service.settle(id)).toBe(false);
    expect(await prizes()).toHaveLength(0);

    fills.set(BEN, [fill('b1')]);
    expect((await Promise.all([service.settle(id), service.settle(id)])).sort()).toEqual([false, true]);
    expect(await service.settle(id)).toBe(false);
    const paid = await prizes();
    expect(paid.map((p) => [p.account_id, p.amount])).toEqual([
      [ANN, '5'],
      [ANN, '1'],
      [BEN, '3'],
    ]);
    const settled = await sql<{ prizes_total: string }[]>`
      SELECT trim_scale(prizes_total)::text AS prizes_total FROM campaigns.competition_settlements WHERE campaign_id = ${id}`;
    expect(settled.map((s) => s.prizes_total)).toEqual(['9']);
  });
});
