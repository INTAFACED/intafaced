import { campaignsLedgerOver } from './ledger-client.js';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CUSTODY_LAYER_OFF_CODE,
  LedgerError,
  MemoryLedger,
  movesCustomerBalance,
  parseAmount,
  recipes,
  rewardOwedAccount,
  type MemoryLedgerBook,
  type PostRequest,
} from '@intafaced/ledger-client';
import type { CampaignParticipant } from '@intafaced/contracts';
import { type CampaignDefinitionInput } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignService } from './campaigns.js';
import { DistributionService, READ_GRACE_MS, distributionKeyOf } from './distributions.js';
import { PayoutSaga, ledgerRewardId } from './payouts.js';
import { ageDistributionRun } from './test-age-door.js';
import type { EquitySource } from './venue-equity.js';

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
const BEN = '00000000-0000-4000-8000-0000000000b2';
const CAT = '00000000-0000-4000-8000-0000000000c3';
const DAN = '00000000-0000-4000-8000-0000000000d4';
const FUNDER = '00000000-0000-4000-8000-0000000000f6';
const MIN = 60_000;
const HOUR = 3_600_000;
const PAY_DECIMALS = 6;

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
  name: `TEST airdrop ${(names += 1)}`,
  type: 'distribution',
  rules: 'TEST rules: join before the snapshot; your share of the TEST pool follows your venue equity at the snapshot.',
  startsAt: new Date(Date.now() - HOUR).toISOString(),
  endsAt: new Date(Date.now() + 24 * HOUR).toISOString(),
  participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
  budget: { asset: 'USDC', limit: '0.05' },
  limits: { perCustomer: { count: 1, periodSeconds: 86_400 }, totalRedemptions: null },
  reward: null,
  distribution: { kind: 'airdrop', snapshotAt: new Date(Date.now() + 5 * MIN).toISOString(), equityAsset: 'USDC' },
  ...over,
});

let book: MemoryLedger;
let saga: PayoutSaga;
let campaigns: CampaignService;
let equities: Map<string, string | 'unread' | 'throw'>;
let reads: string[];
let clock: number | null;
let distributions: DistributionService;

const equity: EquitySource = {
  equity: async (userId, asset) => {
    expect(asset).toBe('USDC');
    reads.push(userId);
    const e = equities.get(userId) ?? '0';
    if (e === 'throw') throw new Error('TEST: the process stopped here');
    return e === 'unread' ? { unread: 'trade.venue.venue_down' } : { venueId: 'test-venue', asOf: new Date().toISOString(), equity: e };
  },
};

beforeEach(async () => {
  if (!db) return;
  await db.sql`TRUNCATE campaigns.campaigns, campaigns.participations, campaigns.reward_intents, campaigns.redemption_attempts,
    campaigns.distribution_runs, campaigns.distribution_standings, campaigns.audit_log CASCADE`;
  book = new MemoryLedger();
  const ledger: MemoryLedgerBook = {
    post: async (request: PostRequest) => {
      if (movesCustomerBalance(request.entries)) throw new LedgerError('custody layer off', CUSTODY_LAYER_OFF_CODE);
      return book.post(request);
    },
    balance: (ref) => book.balance(ref),
    balances: (t, id) => book.balances(t, id),
    getTx: (id) => book.getTx(id),
    getTxByKey: (key) => book.getTxByKey(key),
  };
  await book.post(recipes.deposit({ userId: FUNDER, assetId: 'USDC', amount: parseAmount('100'), rail: 'test', railRef: 'seed' }));
  await book.post(
    recipes.feeCharge({ chargeId: 'seed', userId: FUNDER, module: 'trade', mode: 'asset', assetId: 'USDC', amount: parseAmount('100') }),
  );
  await book.post(recipes.sweepFeesToRewards({ windowId: 'seed', sourceModule: 'trade', assetId: 'USDC', amount: parseAmount('100') }));
  saga = new PayoutSaga({
    sql: db.sql,
    ledger: campaignsLedgerOver(ledger),
    reconcileAfterSeconds: 0,
    rewardCeiling: { perCampaign: parseAmount('100'), total: parseAmount('1000') },
  });
  clock = null;
  campaigns = new CampaignService({ sql: db.sql, timeZone: () => 'UTC', participants });
  equities = new Map();
  reads = [];
  distributions = new DistributionService({
    sql: db.sql,
    saga,
    equity,
    payDecimals: PAY_DECIMALS,
    now: () => new Date(clock ?? Date.now()),
  });
});

async function live(over: Partial<CampaignDefinitionInput> = {}) {
  const c = await campaigns.create({ definition: definition(over), actor: A });
  await campaigns.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
  await campaigns.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
  await campaigns.transition({ id: c.id, action: 'activate', revision: 1, actor: A });
  return c;
}

async function joinedThenSnapshot(campaignId: string, accounts: readonly string[]) {
  for (const accountId of accounts) await campaigns.join({ campaignId, accountId });
  clock = Date.now() + 6 * MIN;
}

const intents = async (campaignId: string) =>
  db!.sql<{ reward_key: string; account_id: string; amount: string; state: string; period: string }[]>`
    SELECT reward_key, account_id, amount::text AS amount, state, period FROM campaigns.reward_intents
    WHERE campaign_id = ${campaignId} ORDER BY reward_key`;

async function reconciles(campaignId: string) {
  const [run] = await db!.sql<{ pool: string; shares_total: string; total_equity: string; state: string }[]>`
    SELECT pool::text AS pool, shares_total::text AS shares_total, total_equity::text AS total_equity, state
    FROM campaigns.distribution_runs WHERE campaign_id = ${campaignId}`;
  expect(run!.state).toBe('owed');
  let owed = 0n;
  for (const r of await intents(campaignId)) {
    expect(r.state, r.reward_key).toBe('owed');
    expect(r.reward_key).toBe(distributionKeyOf(campaignId, r.account_id));
    const amount = parseAmount(r.amount);
    expect((await book.balance(rewardOwedAccount(ledgerRewardId(campaignId, r.reward_key)))).amount, r.reward_key).toBe(amount);
    owed += amount;
  }
  expect(parseAmount(run!.shares_total)).toBe(owed);
  expect(owed).toBe(parseAmount(run!.total_equity) === 0n ? 0n : parseAmount(run!.pool));
  const outside = await db!.sql<{ account_id: string }[]>`
    SELECT s.account_id FROM campaigns.distribution_standings s
    JOIN campaigns.reward_intents i ON i.reward_key = s.reward_key
    WHERE s.campaign_id = ${campaignId} AND s.standing <> 'counted'`;
  expect(outside).toEqual([]);
}


describe.skipIf(!available)('airdrop distributions (J-campaigns-13)', () => {




  it('the tick runs an airdrop activated before its start time, whose stored state is still scheduled (#10260)', async () => {
    const c = await live();
    await db!.sql`UPDATE campaigns.campaigns SET state = 'scheduled' WHERE id = ${c.id}`;
    equities.set(ANN, '100');
    await joinedThenSnapshot(c.id, [ANN]);
    await distributions.tick();
    expect((await intents(c.id)).map((r) => [r.account_id, r.amount])).toEqual([[ANN, '0.050000000000000000']]);
    await reconciles(c.id);
  });



  it('the operator plan names each account: counted with its share, a negative excluded, an unread one waiting then held out once the run is aged (J-campaigns-19 #5)', async () => {
    const c = await live();
    expect(await distributions.plan(c.id)).toMatchObject({ state: 'not_started', snapshotAt: null, accounts: [], pool: '0.05' });
    equities.set(ANN, '30').set(BEN, 'unread').set(CAT, '10').set(DAN, '-4');
    await joinedThenSnapshot(c.id, [ANN, BEN, CAT, DAN]);
    await distributions.run(c.id);
    const reading = await distributions.plan(c.id);
    expect(reading.state).toBe('reading');
    expect(reading.accounts.find((a) => a.accountId === BEN)).toMatchObject({ standing: 'waiting', reason: 'trade.venue.venue_down' });
    expect(await distributions.run(c.id)).toMatchObject({ state: 'reading' });
    expect(await ageDistributionRun(db!.sql)(c.id, READ_GRACE_MS + 1_000)).toMatchObject({ state: 'reading' });
    expect(await distributions.run(c.id)).toMatchObject({ state: 'owed', heldOut: 1, excludedNegative: 1, sharesTotal: '0.05' });
    const built = await distributions.plan(c.id);
    expect(built).toMatchObject({ state: 'owed', pool: '0.05', sharesTotal: '0.05', totalEquity: '40' });
    const by = (id: string) => built.accounts.find((a) => a.accountId === id)!;
    expect(by(ANN)).toMatchObject({ standing: 'counted', equity: '30', share: '0.0375', rewardState: 'owed', chainTx: null });
    expect(by(CAT)).toMatchObject({ standing: 'counted', equity: '10', share: '0.0125' });
    expect(by(DAN)).toMatchObject({ standing: 'excluded_negative', equity: '-4', share: null, rewardKey: null });
    expect(by(BEN)).toMatchObject({ standing: 'held_out', equity: null, reason: 'trade.venue.venue_down', share: null, rewardKey: null });
    expect(await ageDistributionRun(db!.sql)(c.id, 1_000)).toBeNull();
    await reconciles(c.id);
  });




});
