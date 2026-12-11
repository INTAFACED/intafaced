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
  campaignBudgetAccount,
  movesCustomerBalance,
  parseAmount,
  recipes,
  rewardOwedAccount,
  userAvailable,
  type MemoryLedgerBook,
  type PostRequest,
} from '@intafaced/ledger-client';
import type { CampaignParticipant } from '@intafaced/contracts';
import type { CampaignDefinitionInput } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignService } from './campaigns.js';
import type { CompetitionFill, CompetitionFillSource } from './competitions.js';
import { FeeRebateService } from './fee-rebates.js';
import { PayoutSaga, ledgerRewardId } from './payouts.js';
import { VoucherService } from './vouchers.js';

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
const ME = '00000000-0000-4000-8000-0000000000a7';
const FUNDER = '00000000-0000-4000-8000-0000000000c7';
const HOUR = 3_600_000;
const VENUE = 'test-venue';
const participants = {
  read: async (userId: string): Promise<CampaignParticipant> => ({
    userId,
    accountType: 'individual',
    region: 'DE',
    status: 'active',
    kycTier: 'basic',
  }),
};

let names = 0;
const definition = (
  feeRebate: { rebateBps: number; delaySeconds: number },
  face = '0.003',
  over: Partial<CampaignDefinitionInput> = {},
): CampaignDefinitionInput => ({
  name: `TEST fee rebate ${(names += 1)}`,
  type: 'voucher',
  rules: 'TEST fee rebate rules',
  startsAt: new Date(Date.now() - HOUR).toISOString(),
  endsAt: new Date(Date.now() + 30 * 24 * HOUR).toISOString(),
  participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
  budget: { asset: 'USDC', limit: '10' },
  reward: { asset: 'USDC', amount: face },
  limits: { perCustomer: { count: 100, periodSeconds: 86_400 }, totalRedemptions: null },
  vouchers: { claimBy: new Date(Date.now() + 24 * HOUR).toISOString(), useBy: new Date(Date.now() + 48 * HOUR).toISOString(), feeRebate },
  ...over,
});
const campaigns = () => new CampaignService({ sql: db!.sql, timeZone: () => 'UTC', participants });
async function live(def: CampaignDefinitionInput) {
  const s = campaigns();
  const c = await s.create({ definition: def, actor: A });
  await s.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
  await s.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
  return s.transition({ id: c.id, action: 'activate', revision: 1, actor: A });
}

function custodyOff(inner: MemoryLedger): MemoryLedgerBook {
  return {
    post: async (request: PostRequest) => {
      if (movesCustomerBalance(request.entries)) throw new LedgerError('custody layer off', CUSTODY_LAYER_OFF_CODE);
      return inner.post(request);
    },
    balance: (ref) => inner.balance(ref),
    balances: (t, id) => inner.balances(t, id),
    getTx: (id) => inner.getTx(id),
    getTxByKey: (key) => inner.getTxByKey(key),
  };
}

let venue: { fills: CompetitionFill[]; unread: string | null };
const fills: CompetitionFillSource = {
  async ourFills(_userId, since) {
    if (venue.unread) return { unread: venue.unread };
    return { venueId: VENUE, asOf: new Date().toISOString(), fills: venue.fills.filter((f) => new Date(f.filledAt) >= since) };
  },
};
let fillNo = 0;
const fill = (builderFee: string, over: Partial<CompetitionFill> = {}): CompetitionFill => ({
  fillId: `fill-${(fillNo += 1)}`,
  venueAccount: '0xabc',
  symbol: 'BTC-USDC',
  quoteAsset: 'USDC',
  notional: '60',
  builderFee,
  feeAsset: 'USDC',
  filledAt: new Date().toISOString(),
  ...over,
});

let book: MemoryLedger;
let saga: PayoutSaga;
let vouchers: VoucherService;
let rebates: FeeRebateService;

async function seedRewardsEngine(amount: string) {
  const ref = `seed-${Date.now()}-${Math.random()}`;
  await book.post(recipes.deposit({ userId: FUNDER, assetId: 'USDC', amount: parseAmount(amount), rail: 'test', railRef: ref }));
  await book.post(
    recipes.feeCharge({ chargeId: ref, userId: FUNDER, module: 'trade', mode: 'asset', assetId: 'USDC', amount: parseAmount(amount) }),
  );
  await book.post(recipes.sweepFeesToRewards({ windowId: ref, sourceModule: 'trade', assetId: 'USDC', amount: parseAmount(amount) }));
}

async function claimed(feeRebate = { rebateBps: 5000, delaySeconds: 3600 }, face = '0.003') {
  const c = await live(definition(feeRebate, face));
  const code = `TEST-RB-${(names += 1)}`;
  await campaigns().issueVoucher({ campaignId: c.id, code, actor: A });
  return vouchers.claim({ code, accountId: ME, source: '203.0.113.7' });
}
const mine = async () => (await vouchers.mine({ accountId: ME })).vouchers;

async function invariant() {
  const over = await db!.sql`
    SELECT v.id FROM campaigns.vouchers v
    WHERE v.kind = 'fee_rebate' AND (SELECT COALESCE(sum(a.amount), 0) FROM campaigns.fee_rebate_accruals a WHERE a.voucher_id = v.id) > v.face_amount`;
  expect(over).toHaveLength(0);
  const rows = await db!.sql<
    { reward_key: string; campaign_id: string; account_id: string; amount: string; state: string; accrued: string }[]
  >`
    SELECT i.reward_key, i.campaign_id, i.account_id, i.amount::text AS amount, i.state, a.amount::text AS accrued
    FROM campaigns.fee_rebate_accruals a JOIN campaigns.reward_intents i ON i.reward_key = a.reward_key`;
  const counted = await db!.sql`SELECT count(*)::int AS n FROM campaigns.fee_rebate_accruals`;
  expect(rows).toHaveLength(Number(counted[0]?.n));
  for (const r of rows) {
    expect(parseAmount(r.amount), r.reward_key).toBe(parseAmount(r.accrued));
    const owed = (await book.balance(rewardOwedAccount(ledgerRewardId(r.campaign_id, r.reward_key)))).amount;
    expect(owed, r.reward_key).toBe(r.state === 'owed' ? parseAmount(r.amount) : 0n);
    expect((await book.balance(campaignBudgetAccount(r.campaign_id))).amount).toBe(0n);
    expect((await book.balance(userAvailable(r.account_id, 'USDC'))).amount).toBe(0n);
  }
  expect(book.reconcile()).toEqual({ ok: true });
}

if (!db) {
} else {
  describe('fee rebate coupons (Postgres)', () => {
    beforeEach(async () => {
      await db.sql`TRUNCATE campaigns.fee_rebate_accruals, campaigns.fee_saver_uses, campaigns.redemption_attempts,
        campaigns.reward_intents, campaigns.vouchers, campaigns.voucher_attempts, campaigns.campaign_revisions,
        campaigns.audit_log, campaigns.campaigns CASCADE`;
      book = new MemoryLedger();
      saga = new PayoutSaga({
        sql: db.sql,
        ledger: campaignsLedgerOver(custodyOff(book)),
        reconcileAfterSeconds: 1,
        rewardCeiling: { perCampaign: parseAmount('100'), total: parseAmount('1000') },
      });
      const limits = { perAccount: 100, perAddress: 100, windowSeconds: 3600 };
      vouchers = new VoucherService({ sql: db.sql, participants, campaigns: campaigns(), saga, attemptLimits: () => limits });
      rebates = new FeeRebateService({ sql: db.sql, saga, fills, payDecimals: 6 });
      venue = { fills: [], unread: null };
      await seedRewardsEngine('5');
    });




    it('keeps a rebate payable when the coupon face caps the accrual', async () => {
      const coupon = await claimed({ rebateBps: 5000, delaySeconds: 3600 }, '0.0010005');
      venue.fills.push(fill('0.004'));
      await rebates.tick();

      const current = (await mine()).find((v) => v.id === coupon.id)!;
      expect(current.redemptions.map((r) => r.amount)).toEqual(['0.001']);
      venue.fills.push(fill('0.004'));
      await rebates.tick();
      expect((await mine()).find((v) => v.id === coupon.id)!.redemptions).toHaveLength(1);
      await invariant();
    });


  });
}
