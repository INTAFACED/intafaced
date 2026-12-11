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
import type { CampaignDefinitionInput, CampaignPool } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignService } from './campaigns.js';
import type { CompetitionFill } from './competitions.js';
import { PayoutSaga, ledgerRewardId } from './payouts.js';
import { PoolService, poolKeyOf } from './pools.js';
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
const FUNDER = '00000000-0000-4000-8000-0000000000f6';
const MIN = 60_000;
const HOUR = 3_600_000;
const PAY_DECIMALS = 6;
const DAY_SECONDS = 600;

const participants = {
  read: async (userId: string): Promise<CampaignParticipant> => ({
    userId,
    accountType: 'individual',
    region: 'DE',
    status: 'active',
    kycTier: 'full',
  }),
};

const TERMS: CampaignPool = { activityAsset: 'USDC', dailySlice: '1', perUserCap: '0.5', minBalance: '10', daySeconds: DAY_SECONDS };
let started: number;
let names = 0;
const definition = (over: Partial<CampaignDefinitionInput> = {}): CampaignDefinitionInput => ({
  name: `TEST pool ${(names += 1)}`,
  type: 'pool',
  rules: 'TEST rules: trade on the venue through INTAFACED; each day the slice is shared by activity, capped per person.',
  startsAt: new Date(started).toISOString(),
  endsAt: new Date(started + 24 * HOUR).toISOString(),
  participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
  budget: { asset: 'USDC', limit: '10' },
  limits: { perCustomer: { count: 1, periodSeconds: 86_400 }, totalRedemptions: null },
  reward: null,
  pool: TERMS,
  ...over,
});

let book: MemoryLedger;
let saga: PayoutSaga;
let campaigns: CampaignService;
let fills: Map<string, CompetitionFill[] | 'unread'>;
let balances: Map<string, string | 'unread'>;
let clock: number | null;
let pools: PoolService;

const at = (dayNumber: number, minute: number) => new Date(started + (dayNumber - 1) * DAY_SECONDS * 1000 + minute * MIN).toISOString();
const fill = (fillId: string, notional: string, filledAt: string, over: Partial<CompetitionFill> = {}): CompetitionFill => ({
  fillId,
  venueAccount: '0xowner',
  symbol: 'BTC-USDC',
  quoteAsset: 'USDC',
  notional,
  builderFee: '0.3',
  filledAt,
  ...over,
});

beforeEach(async () => {
  if (!db) return;
  await db.sql`TRUNCATE campaigns.campaigns, campaigns.participations, campaigns.reward_intents, campaigns.redemption_attempts,
    campaigns.pool_days, campaigns.pool_day_shares, campaigns.audit_log CASCADE`;
  started = Date.now() - 25 * MIN;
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
  fills = new Map();
  balances = new Map();
  const equity: EquitySource = {
    equity: async (userId) => {
      const b = balances.get(userId) ?? '100';
      return b === 'unread' ? { unread: 'trade.venue.venue_down' } : { venueId: 'test-venue', asOf: new Date().toISOString(), equity: b };
    },
  };
  pools = new PoolService({
    sql: db.sql,
    saga,
    fills: {
      ourFills: async (userId) => {
        const list = fills.get(userId) ?? [];
        return list === 'unread'
          ? { unread: 'trade.venue.venue_down' }
          : { venueId: 'test-venue', asOf: new Date().toISOString(), fills: list };
      },
    },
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

async function joined(campaignId: string, accounts: readonly string[]) {
  for (const accountId of accounts) await campaigns.join({ campaignId, accountId });
  await db!.sql`UPDATE campaigns.participations SET created_at = ${new Date(started)} WHERE campaign_id = ${campaignId}`;
}

const intents = async (campaignId: string) =>
  db!.sql<{ reward_key: string; account_id: string; amount: string; state: string; period: string }[]>`
    SELECT reward_key, account_id, amount::text AS amount, state, period FROM campaigns.reward_intents
    WHERE campaign_id = ${campaignId} ORDER BY reward_key`;

async function reconciles(campaignId: string) {
  const days = await db!.sql<{ day: number; slice: string; shares_total: string; remainder: string }[]>`
    SELECT day, slice::text AS slice, shares_total::text AS shares_total, remainder::text AS remainder
    FROM campaigns.pool_days WHERE campaign_id = ${campaignId} ORDER BY day`;
  const owed = await intents(campaignId);
  for (const d of days) {
    const mine = owed.filter((r) => r.period === `pool:${d.day}`);
    const total = mine.reduce((n, r) => n + parseAmount(r.amount), 0n);
    expect(total).toBe(parseAmount(d.shares_total));
    expect(parseAmount(d.shares_total) + parseAmount(d.remainder)).toBe(parseAmount(d.slice));
    for (const r of mine) {
      expect(r.state, r.reward_key).toBe('owed');
      expect(r.reward_key).toBe(poolKeyOf(campaignId, d.day, r.account_id));
      expect(parseAmount(r.amount)).toBeLessThanOrEqual(parseAmount(TERMS.perUserCap!));
      expect((await book.balance(rewardOwedAccount(ledgerRewardId(campaignId, r.reward_key)))).amount, r.reward_key).toBe(
        parseAmount(r.amount),
      );
    }
  }
  const below = await db!.sql`
    SELECT 1 FROM campaigns.pool_day_shares WHERE campaign_id = ${campaignId} AND NOT eligible AND reward_key IS NOT NULL`;
  expect(below).toHaveLength(0);
}

describe.skipIf(!available)('reward pools paying daily (J-campaigns-13)', () => {



  it('the tick settles a pool activated before its start time, whose stored state is still scheduled (#10260)', async () => {
    const c = await live();
    await db!.sql`UPDATE campaigns.campaigns SET state = 'scheduled' WHERE id = ${c.id}`;
    await joined(c.id, [ANN]);
    fills.set(ANN, [fill('a1', '10', at(1, 1))]);
    await pools.tick();
    expect((await intents(c.id)).filter((r) => r.period === 'pool:1').map((r) => [r.account_id, r.amount])).toEqual([
      [ANN, '0.500000000000000000'],
    ]);
    await reconciles(c.id);
  });



});
