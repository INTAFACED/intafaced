import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { CampaignParticipant } from '@intafaced/contracts';
import type { CampaignDefinitionInput } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignService } from './campaigns.js';
import { type TierPassDoor } from './trial-passes.js';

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

const participants = {
  read: async (userId: string): Promise<CampaignParticipant> => ({
    userId,
    accountType: 'individual',
    region: 'DE',
    status: 'active',
    kycTier: 'full',
  }),
};

let names = 0;
const definition = (over: Partial<CampaignDefinitionInput> = {}): CampaignDefinitionInput => ({
  name: `TEST trial pass ${(names += 1)}`,
  type: 'trial_pass',
  rules: 'TEST rules: a VIP trial pass at the TEST tier for two minutes, granted as a reward.',
  startsAt: new Date(Date.now() - HOUR).toISOString(),
  endsAt: new Date(Date.now() + 24 * HOUR).toISOString(),
  participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
  limits: { perCustomer: { count: 1, periodSeconds: 86_400 }, totalRedemptions: null },
  reward: null,
  trialPass: { tierId: 'test-vip-1', seconds: 120 },
  ...over,
});

let campaigns: CampaignService;
let sent: Parameters<TierPassDoor['grant']>[0][];
let answer: Awaited<ReturnType<TierPassDoor['grant']>> | null;

beforeEach(async () => {
  if (!db) return;
  await db.sql`TRUNCATE campaigns.campaigns, campaigns.participations, campaigns.audit_log CASCADE`;
  campaigns = new CampaignService({ sql: db.sql, timeZone: () => 'UTC', participants });
  sent = [];
  answer = null;
});

async function live(over: Partial<CampaignDefinitionInput> = {}) {
  const c = await campaigns.create({ definition: definition(over), actor: A });
  await campaigns.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
  await campaigns.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
  await campaigns.transition({ id: c.id, action: 'activate', revision: 1, actor: A });
  return c;
}


describe.skipIf(!available)('trial pass campaigns', () => {

  it('a live trial pass is listed and opens for a customer with no budget line, since it pays nothing (J-campaigns-01 #3)', async () => {
    const c = await live();
    const listed = (await campaigns.catalogue(ANN)).campaigns.find((v) => v.id === c.id);
    expect(listed).toMatchObject({ id: c.id, type: 'trial_pass', state: 'active', budget: null, reward: null });
    expect(await campaigns.get({ id: c.id, accountId: ANN })).toMatchObject({ id: c.id, budget: null, reward: null });
  });



});
