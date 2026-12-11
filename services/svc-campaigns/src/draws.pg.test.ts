import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { CampaignParticipant } from '@intafaced/contracts';
import { type CampaignDefinitionInput, type CampaignDraw } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignService } from './campaigns.js';
import type { CompetitionFill } from './competitions.js';
import { DrawService } from './draws.js';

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
const ANN = '00000000-0000-4000-8000-0000000000a1';
const HOUR = 3_600_000;

let tiers: Map<string, CampaignParticipant['kycTier'] | 'unread'>;
const participants = {
  read: async (userId: string): Promise<CampaignParticipant | null> => {
    const tier = tiers.get(userId) ?? 'basic';
    if (tier === 'unread') return null;
    return { userId, accountType: 'individual', region: 'DE', status: 'active', kycTier: tier };
  },
};

const TERMS: CampaignDraw = {
  chancesPerFill: 2,
  caps: [
    { userType: 'none', cap: 0 },
    { userType: 'basic', cap: 5 },
    { userType: 'full', cap: 10 },
    { userType: 'institutional', cap: 10 },
  ],
  prizes: [
    { rank: 1, amount: '5' },
    { rank: 2, amount: '3' },
  ],
};
let names = 0;
const definition = (over: Partial<CampaignDefinitionInput> = {}): CampaignDefinitionInput => ({
  name: `TEST draw ${(names += 1)}`,
  type: 'draw',
  rules: 'TEST rules: trade on the venue through INTAFACED to earn chances.',
  startsAt: new Date(Date.now() - HOUR).toISOString(),
  endsAt: new Date(Date.now() + 24 * HOUR).toISOString(),
  participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
  budget: { asset: 'USDC', limit: '10' },
  limits: { perCustomer: { count: 1, periodSeconds: 86_400 }, totalRedemptions: null },
  reward: null,
  draw: TERMS,
  ...over,
});

let campaigns: CampaignService;
let fills: Map<string, CompetitionFill[] | 'unread'>;
let draws: DrawService;

const fill = (fillId: string, over: Partial<CompetitionFill> = {}): CompetitionFill => ({
  fillId,
  venueAccount: '0xowner',
  symbol: 'BTC-USDC',
  quoteAsset: 'USDC',
  notional: '100',
  builderFee: '0.03',
  filledAt: new Date(Date.now() - 1_000).toISOString(),
  ...over,
});

beforeEach(async () => {
  if (!db) return;
  await db.sql`TRUNCATE campaigns.campaigns, campaigns.participations, campaigns.reward_intents, campaigns.draw_seeds,
    campaigns.draw_reads, campaigns.draw_chances, campaigns.audit_log CASCADE`;
  tiers = new Map();
  campaigns = new CampaignService({ sql: db.sql, timeZone: () => 'UTC', participants });
  fills = new Map();
  draws = new DrawService({
    sql: db.sql,
    participants,
    fills: {
      ourFills: async (userId) => {
        const list = fills.get(userId) ?? [];
        return list === 'unread'
          ? { unread: 'trade.venue.venue_down' }
          : { venueId: 'test-venue', asOf: new Date().toISOString(), fills: list };
      },
    },
  });
});

async function live(over: Partial<CampaignDefinitionInput> = {}) {
  const c = await campaigns.create({ definition: definition(over), actor: A });
  await campaigns.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
  await campaigns.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
  await campaigns.transition({ id: c.id, action: 'activate', revision: 1, actor: A });
  return c;
}

async function enter(campaignId: string, accountId: string) {
  await campaigns.join({ campaignId, accountId });
  await db!.sql`UPDATE campaigns.participations SET created_at = created_at - interval '1 minute'
    WHERE campaign_id = ${campaignId} AND account_id = ${accountId}`;
}



describe.skipIf(!available)('draws (J-campaigns-12)', () => {


  it('the pass counts chances in a draw activated before its start time, whose stored state is still scheduled (#10260)', async () => {
    const c = await live();
    await db!.sql`UPDATE campaigns.campaigns SET state = 'scheduled' WHERE id = ${c.id}`;
    await enter(c.id, ANN);
    fills.set(ANN, [fill('f1')]);
    await draws.tick();
    const [row] = await db!.sql<{ n: number }[]>`
      SELECT COALESCE(sum(chances), 0)::int AS n FROM campaigns.draw_chances WHERE campaign_id = ${c.id} AND account_id = ${ANN}`;
    expect(row!.n).toBe(2);
  });



});
