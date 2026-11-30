import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { afterAll, describe, expect, it } from 'vitest';
import { MemoryLedger, parseAmount, recipes } from '@intafaced/ledger-client';
import type { CampaignParticipant } from '@intafaced/contracts';
import type { CampaignDefinitionInput } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignService } from './campaigns.js';
import { DistributionService } from './distributions.js';
import { PayoutSaga } from './payouts.js';
import type { EquitySource } from './venue-equity.js';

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
const ANN = '00000000-0000-4000-8000-0000000000a1';
const FUNDER = '00000000-0000-4000-8000-0000000000f6';
const MIN = 60_000;
const HOUR = 3_600_000;

(db ? describe : describe.skip)('a campaign activated before its start time is run by tick() once live (#10260)', () => {
  it('DistributionService.tick() runs an airdrop that was activated ahead of startsAt (stored as scheduled)', async () => {
    const book = new MemoryLedger();
    const seedAmt = parseAmount('100');
    await book.post(recipes.deposit({ userId: FUNDER, assetId: 'USDC', amount: seedAmt, rail: 'test', railRef: 'seed-3' }));
    await book.post(
      recipes.feeCharge({ chargeId: 'seed-3', userId: FUNDER, module: 'trade', mode: 'asset', assetId: 'USDC', amount: seedAmt }),
    );
    await book.post(recipes.sweepFeesToRewards({ windowId: 'seed-3', sourceModule: 'trade', assetId: 'USDC', amount: seedAmt }));

    const t0 = Date.now();
    let clock = t0;
    const now = () => new Date(clock);
    const participants = {
      read: async (userId: string): Promise<CampaignParticipant> => ({
        userId,
        accountType: 'individual',
        region: 'DE',
        status: 'active',
        kycTier: 'full',
      }),
    };
    const campaigns = new CampaignService({ sql: db!.sql, timeZone: () => 'UTC', participants, now });
    const saga = new PayoutSaga({
      sql: db!.sql,
      ledger: book,
      reconcileAfterSeconds: 0,
      rewardCeiling: { perCampaign: parseAmount('100'), total: parseAmount('1000') },
    });
    const equity: EquitySource = {
      equity: async () => ({ venueId: 'test-venue', asOf: now().toISOString(), equity: '100' }),
    };
    const distributions = new DistributionService({ sql: db!.sql, saga, equity, payDecimals: 6, now });

    const def: CampaignDefinitionInput = {
      name: 'TEST scheduled airdrop',
      type: 'distribution',
      rules: 'TEST rules',
      startsAt: new Date(t0 + MIN).toISOString(),
      endsAt: new Date(t0 + 24 * HOUR).toISOString(),
      participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
      budget: { asset: 'USDC', limit: '0.05' },
      limits: { perCustomer: { count: 1, periodSeconds: 86_400 }, totalRedemptions: null },
      reward: null,
      distribution: { kind: 'airdrop', snapshotAt: new Date(t0 + 5 * MIN).toISOString(), equityAsset: 'USDC' },
    };

    const c = await campaigns.create({ definition: def, actor: A });
    await campaigns.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
    await campaigns.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
    const activated = await campaigns.transition({ id: c.id, action: 'activate', revision: 1, actor: A });
    expect(activated.state).toBe('scheduled');

    // Start passes: customer joins while effectiveState is 'active'.
    clock = t0 + 2 * MIN;
    await campaigns.join({ campaignId: c.id, accountId: ANN });

    // Snapshot passes: tick() must take the snapshot and owe ANN's share.
    clock = t0 + 6 * MIN;
    await distributions.tick();

    const runs = await db!.sql<{ state: string }[]>`SELECT state FROM campaigns.distribution_runs WHERE campaign_id = ${c.id}`;
    expect(runs).toEqual([{ state: 'owed' }]);
  });
});
