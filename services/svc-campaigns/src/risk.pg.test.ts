import { campaignsLedgerOver } from './ledger-client.js';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { CUSTODY_LAYER_OFF_CODE, LedgerError, MemoryLedger, movesCustomerBalance, parseAmount, recipes, rewardOwedAccount, userAvailable, type MemoryLedgerBook, type PostRequest, type RewardCeiling, stampPostAttempts } from '@intafaced/ledger-client';
import type { CampaignParticipant } from '@intafaced/contracts';
import type { CampaignDefinitionInput, CampaignTasks } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignService } from './campaigns.js';
import { FeeRebateService } from './fee-rebates.js';
import { PayoutSaga, ledgerRewardId } from './payouts.js';
import { RewardPayer, rewardsPaidToWallet, unitsOf, type RewardChain } from './reward-payer.js';
import { RiskService } from './risk.js';
import { TaskService } from './tasks.js';
import type { VenueDepositSource } from './venue-deposits.js';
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
const ABUSER = '00000000-0000-4000-8000-0000000000a1';
const OTHER = '00000000-0000-4000-8000-0000000000a2';
const FROZEN_ONE = '00000000-0000-4000-8000-0000000000a3';
const FUNDER = '00000000-0000-4000-8000-0000000000c3';
const HOUR = 3_600_000;
const CEILING: RewardCeiling = { perCampaign: parseAmount('50'), total: parseAmount('100') };
const OURS = '0x00000000000000000000000000000000ce510001';
const WALLET_OF: Record<string, string> = {
  [ABUSER]: '0x1111111111111111111111111111111111111111',
  [OTHER]: '0x2222222222222222222222222222222222222222',
};
const WALLET = { walletId: 'test-chain:rewards', address: OURS, tokenDecimals: 6 };
const VENUE = 'test-venue-sim';
const WINDOW = 600;

const people = new Map<string, CampaignParticipant>();
const participants = { read: async (userId: string) => people.get(userId) ?? null };
const person = (userId: string, status: CampaignParticipant['status'] = 'active'): CampaignParticipant => ({
  userId,
  accountType: 'individual',
  region: 'DE',
  status,
  kycTier: 'full',
});

const STEPS: CampaignTasks = {
  steps: [{ title: 'TEST buy BTC', event: 'trade.fill', market: null, side: 'buy', count: 1, streakDays: null }],
  claimWindowSeconds: 3600,
  holdSeconds: 0,
  lock: null,
  kycGate: 'basic',
};
let names = 0;
const definition = (holdSeconds = 0): CampaignDefinitionInput => ({
  name: `TEST risk campaign ${(names += 1)}`,
  type: 'task',
  rules: 'TEST rules',
  startsAt: new Date(Date.now() - HOUR).toISOString(),
  endsAt: new Date(Date.now() + 30 * 24 * HOUR).toISOString(),
  participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
  budget: { asset: 'USDC', limit: '100' },
  limits: { perCustomer: { count: 100, periodSeconds: 86_400 }, totalRedemptions: null },
  reward: { asset: 'USDC', amount: '10' },
  tasks: { ...STEPS, holdSeconds },
});

function custodyOff(inner: MemoryLedger) {
  const mode = {
    loseNextReply: false,
    refuseReclaim: false,
    posts: [] as string[],
    onReclaim: null as (() => Promise<void>) | null,
  };
  const ledger: MemoryLedgerBook = {
    post: async (request: PostRequest) => {
      if (movesCustomerBalance(request.entries)) throw new LedgerError('custody layer off', CUSTODY_LAYER_OFF_CODE);
      if (request.idempotencyKey.startsWith('campaigns:reclaim:')) {
        if (mode.onReclaim) {
          const hook = mode.onReclaim;
          mode.onReclaim = null;
          await hook();
        }
        if (mode.refuseReclaim) {
          {
            const frozen = new LedgerError('Ledger posting is frozen: TEST freeze', 'ledger.frozen');
            stampPostAttempts(frozen, 1);
            throw frozen;
          }
        }
      }
      const tx = await inner.post(request);
      mode.posts.push(request.idempotencyKey);
      if (mode.loseNextReply) {
        mode.loseNextReply = false;
        throw new Error('reply lost after the post landed');
      }
      return tx;
    },
    balance: (ref) => inner.balance(ref),
    balances: (t, id) => inner.balances(t, id),
    getTx: (id) => inner.getTx(id),
    getTxByKey: (key) => inner.getTxByKey(key),
  };
  return { ledger, mode };
}

function testChain() {
  const balances = new Map<string, bigint>();
  const transfers: { hash: string; from: string; to: string; units: bigint; block: bigint }[] = [];
  let block = 1n;
  let taken = 0;
  const chain: RewardChain = {
    head: async () => block,
    holds: async (from) => balances.get(from) ?? 0n,
    async send(from, to, units) {
      const hash = `0x${(taken += 1).toString(16).padStart(64, 'b')}`;
      block += 1n;
      balances.set(from, (balances.get(from) ?? 0n) - units);
      balances.set(to, (balances.get(to) ?? 0n) + units);
      transfers.push({ hash, from, to, units, block });
      return hash;
    },
    receipt: async (hash) => (transfers.some((t) => t.hash === hash) ? true : null),
    find: async (from, to, units, fromBlock) =>
      transfers.filter((t) => t.from === from && t.to === to && t.units === units && t.block >= fromBlock).map((t) => t.hash),
  };
  return { chain, balances, transfers };
}

let book: MemoryLedger;
let wire: ReturnType<typeof custodyOff>;
let world: ReturnType<typeof testChain>;
let tasks: TaskService;
let payer: RewardPayer;
let saga: PayoutSaga;
let clock: Date | null;
let campaigns: CampaignService;
const makeRisk = (over: { threshold?: number | null; window?: number | null } = {}) =>
  new RiskService({
    sql: db!.sql,
    ledger: campaignsLedgerOver(wire.ledger),
    participants,
    threshold: over.threshold === undefined ? 2 : over.threshold,
    appealWindowSeconds: over.window === undefined ? WINDOW : over.window,
    now: () => clock ?? new Date(),
  });
let risk: RiskService;

let seeds = 0;
async function seed(engine: string, wallet: string) {
  const ref = `seed-${(seeds += 1)}`;
  await book.post(recipes.deposit({ userId: FUNDER, assetId: 'USDC', amount: parseAmount(engine), rail: 'test', railRef: ref }));
  await book.post(
    recipes.feeCharge({ chargeId: ref, userId: FUNDER, module: 'trade', mode: 'asset', assetId: 'USDC', amount: parseAmount(engine) }),
  );
  await book.post(recipes.sweepFeesToRewards({ windowId: ref, sourceModule: 'trade', assetId: 'USDC', amount: parseAmount(engine) }));
  const a = parseAmount(wallet);
  await book.post(
    recipes.builderFeeEarn({ venueId: VENUE, venueAccount: '0xowner', fillId: `f-${ref}`, assetId: 'USDC', amount: a, userId: FUNDER }),
  );
  await book.post(recipes.builderFeeReceive({ venueId: VENUE, claimId: ref, assetId: 'USDC', amount: a }));
  await book.post(
    recipes.ownFundsMove({
      from: { kind: 'venue-builder-account', venueId: VENUE },
      to: { kind: 'treasury-wallet', walletId: WALLET.walletId },
      assetId: 'USDC',
      amount: a,
      reference: `0x${ref}`,
    }),
  );
  world.balances.set(OURS, (world.balances.get(OURS) ?? 0n) + unitsOf(a, 6)!);
}

async function earn(who: string, { forwarded = true, holdSeconds = 0 } = {}) {
  const c = await campaigns.create({ definition: definition(holdSeconds), actor: A });
  await campaigns.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
  await campaigns.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
  await campaigns.transition({ id: c.id, action: 'activate', revision: 1, actor: A });
  await campaigns.join({ campaignId: c.id, accountId: who });
  await db!.sql`
    INSERT INTO campaigns.task_completions (campaign_id, account_id, completed_at) VALUES (${c.id}, ${who}, now())
    ON CONFLICT DO NOTHING`;
  const fwd: Record<string, string> = forwarded ? { 'x-intafaced-principal': who } : {};
  return (await tasks.claim({ campaignId: c.id, accountId: who, forwarded: fwd })).reward;
}

const rowOf = async (key: string) =>
  (
    await db!.sql<{ state: string; reason: string | null; campaign_id: string; amount: string }[]>`
      SELECT state, reason, campaign_id, amount::text AS amount FROM campaigns.reward_intents WHERE reward_key = ${key}`
  )[0]!;
const postsFor = (key: string, campaignId: string) =>
  wire.mode.posts.filter((k) => k.includes(key) || k.includes(ledgerRewardId(campaignId, key)));

async function invariant() {
  const rows = await db!.sql<{ reward_key: string; campaign_id: string; amount: string; state: string; account_id: string }[]>`
    SELECT reward_key, campaign_id, amount::text AS amount, state, account_id FROM campaigns.reward_intents`;
  for (const r of rows) {
    const rewardId = ledgerRewardId(r.campaign_id, r.reward_key);
    const owed = (await book.balance(rewardOwedAccount(rewardId))).amount;
    const reclaimed = await book.getTxByKey(`campaigns:reclaim:${rewardId}`);
    if (r.state === 'reclaiming') expect(owed, r.reward_key).toBe(reclaimed ? 0n : parseAmount(r.amount));
    else expect(owed, r.reward_key).toBe(r.state === 'owed' ? parseAmount(r.amount) : 0n);
    if (r.state === 'owed') expect(reclaimed, r.reward_key).toBeFalsy();
    const reclaims = wire.mode.posts.filter((k) => k === `campaigns:reclaim:${rewardId}`);
    if (r.state === 'cancelled') expect(reclaims.length, r.reward_key).toBeGreaterThanOrEqual(1);
    if (['review', 'withheld', 'pending_retry'].includes(r.state)) expect(postsFor(r.reward_key, r.campaign_id), r.reward_key).toEqual([]);
    expect((await book.balance(userAvailable(r.account_id, 'USDC'))).amount).toBe(0n);
  }
  for (const key of new Set(wire.mode.posts.filter((k) => k.startsWith('campaigns:reclaim:')))) {
    expect(await book.getTxByKey(key)).toBeTruthy();
  }
  expect(book.reconcile()).toEqual({ ok: true });
}

if (!db) {
} else {
  describe('the risk review of campaign rewards (Postgres)', () => {
    beforeEach(async () => {
      await db.sql`TRUNCATE campaigns.risk_reclaims, campaigns.risk_actions, campaigns.risk_appeals, campaigns.risk_cases,
        campaigns.risk_signals, campaigns.reward_payments, campaigns.redemption_attempts, campaigns.reward_intents,
        campaigns.fee_rebate_accruals, campaigns.voucher_attempts, campaigns.vouchers,
        campaigns.task_progress, campaigns.task_completions, campaigns.pot_fundings, campaigns.participations,
        campaigns.eligibility_reviews, campaigns.audit_log, campaigns.campaigns CASCADE`;
      people.clear();
      for (const id of [ABUSER, OTHER]) people.set(id, person(id));
      people.set(FROZEN_ONE, person(FROZEN_ONE, 'frozen'));
      book = new MemoryLedger();
      wire = custodyOff(book);
      world = testChain();
      clock = null;
      campaigns = new CampaignService({ sql: db.sql, timeZone: () => 'UTC', participants });
      risk = makeRisk();
      saga = new PayoutSaga({
        sql: db.sql,
        ledger: campaignsLedgerOver(wire.ledger),
        reconcileAfterSeconds: 1,
        rewardCeiling: CEILING,
        gate: risk,
      });
      risk.useSaga(saga);
      const wallets: VenueDepositSource = {
        wallets: async (forwarded) => {
          const who = forwarded['x-intafaced-principal'];
          return who && WALLET_OF[who] ? [WALLET_OF[who]!] : null;
        },
        deposits: async () => null,
      };
      tasks = new TaskService({
        sql: db.sql,
        participants,
        saga,
        markets: null,
        timeZone: () => 'UTC',
        rollbackWindowSeconds: 86_400,
        venueDeposits: wallets,
        rewardsPaidTo: rewardsPaidToWallet(db.sql),
        now: () => clock ?? new Date(),
      });
      payer = new RewardPayer({
        sql: db.sql,
        ledger: campaignsLedgerOver(wire.ledger),
        chain: world.chain,
        wallet: WALLET,
        postingEnabled: async () => true,
        now: () => clock ?? new Date(),
      });
      await seed('100', '100');
    });







    it('overturned before its hold ends, the reward’s hold still runs: paid only after the hold ends with the account active (#5, #9995)', async () => {
      await risk.recordSignal({ kind: 'device', subject: 'device:TEST-9995', accountIds: [ABUSER] }, A);
      await risk.recordSignal({ kind: 'anti_churn', subject: 'churn:TEST-9995', accountIds: [ABUSER] }, A);
      const start = new Date();
      clock = start;
      const held = await earn(ABUSER, { holdSeconds: 3600 });
      expect(held.state).toBe('review');
      await risk.revoke({ accountId: ABUSER, reason: 'TEST abuse', actor: A });
      await risk.appeal({ accountId: ABUSER, text: 'TEST I am one person' });
      await risk.decideAppeal({ accountId: ABUSER, outcome: 'overturned', reason: 'TEST one person', actor: B });
      expect((await rowOf(held.rewardKey)).state).toBe('owed');
      expect(await payer.pass()).toEqual({ sent: 0, paid: 0 });
      expect(world.transfers).toEqual([]);
      clock = new Date(start.getTime() + 3600 * 1000 + 1000);
      await tasks.releaseHolds();
      const lines = await db.sql<{ outcome: string }[]>`
        SELECT outcome FROM campaigns.redemption_attempts WHERE reward_key = ${held.rewardKey} AND outcome = 'released'`;
      expect(lines).toHaveLength(1);
      expect(await payer.pass()).toEqual({ sent: 1, paid: 1 });
      expect(world.transfers.map((t) => t.units)).toEqual([10_000_000n]);
      expect((await rowOf(held.rewardKey)).state).toBe('paid');
      await invariant();
    });


    it('two concurrent revocations serialize under the reclaim lock and post rewardReclaim once', async () => {
      const owed = await earn(ABUSER, { forwarded: false });
      await risk.recordSignal({ kind: 'device', subject: 'device:TEST-race', accountIds: [ABUSER] }, A);
      let concurrent: Promise<unknown> | null = null;
      wire.mode.onReclaim = async () => {
        concurrent = risk.revoke({ accountId: ABUSER, reason: 'TEST concurrent revoke', actor: B });
        for (let i = 0; i < 20_000; i += 1) {
          if (wire.mode.posts.some((k) => k.startsWith('campaigns:reclaim:'))) return;
          const [waiting] = await db.sql<{ n: number }[]>`
            SELECT count(*)::int AS n FROM pg_stat_activity
             WHERE datname = current_database() AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()
          `;
          if ((waiting?.n ?? 0) > 0) return;
          await new Promise((resolve) => setImmediate(resolve));
        }
        throw new Error('concurrent revoke neither posted nor waited on the row lock');
      };
      await risk.revoke({ accountId: ABUSER, reason: 'TEST first revoke', actor: A });
      expect(concurrent).not.toBeNull();
      await concurrent;
      const rewardId = ledgerRewardId((await rowOf(owed.rewardKey)).campaign_id, owed.rewardKey);
      expect(wire.mode.posts.filter((k) => k === `campaigns:reclaim:${rewardId}`)).toHaveLength(1);
      expect((await rowOf(owed.rewardKey)).state).toBe('cancelled');
      expect((await risk.caseOf(ABUSER)).actions.filter((a) => a.action === 'cancel')).toHaveLength(1);
      await invariant();
    });

    it('a voucher reward cancelled by a risk revocation still counts as used and cannot be redeemed again (#12638)', async () => {
      const vouchers = new VoucherService({
        sql: db.sql,
        participants,
        campaigns,
        saga,
        attemptLimits: () => ({ perAccount: 100, perAddress: 100, windowSeconds: 3600 }),
        payTo: (accountId, forwarded) => tasks.recordPayTo(accountId, forwarded),
        now: () => clock ?? new Date(),
      });
      const now = () => clock ?? new Date();
      const voucherCampaign = await campaigns.create({
        definition: {
          name: `TEST risk voucher ${(names += 1)}`,
          type: 'voucher',
          rules: 'TEST rules',
          startsAt: new Date(now().getTime() - HOUR).toISOString(),
          endsAt: new Date(now().getTime() + 30 * 24 * HOUR).toISOString(),
          participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
          budget: { asset: 'USDC', limit: '100' },
          limits: { perCustomer: { count: 100, periodSeconds: 86_400 }, totalRedemptions: null },
          reward: { asset: 'USDC', amount: '10' },
          vouchers: {
            claimBy: new Date(now().getTime() + 24 * HOUR).toISOString(),
            useBy: new Date(now().getTime() + 48 * HOUR).toISOString(),
          },
        },
        actor: A,
      });
      await campaigns.transition({ id: voucherCampaign.id, action: 'submit', revision: 1, actor: A });
      await campaigns.transition({ id: voucherCampaign.id, action: 'approve', revision: 1, actor: B });
      await campaigns.transition({ id: voucherCampaign.id, action: 'activate', revision: 1, actor: A });
      await campaigns.issueVoucher({ campaignId: voucherCampaign.id, code: 'TEST-REV-FULL', actor: A });
      await campaigns.issueVoucher({ campaignId: voucherCampaign.id, code: 'TEST-REV-PART', actor: A });

      await risk.recordSignal({ kind: 'device', subject: 'device:TEST-12638', accountIds: [ABUSER] }, A);
      const full = await vouchers.claim({ code: 'TEST-REV-FULL', accountId: ABUSER, source: '203.0.113.10' });
      const part = await vouchers.claim({ code: 'TEST-REV-PART', accountId: ABUSER, source: '203.0.113.10' });

      const r1 = await vouchers.redeem({ voucherId: full.id, amount: '10', sequence: 1, accountId: ABUSER });
      expect(r1.redemption.reward.state).toBe('owed');
      const p1 = await vouchers.redeem({ voucherId: part.id, amount: '6', sequence: 1, accountId: ABUSER });
      expect(p1.redemption.reward.state).toBe('owed');

      const revoked = await risk.revoke({ accountId: ABUSER, reason: 'TEST voucher abuse', actor: A });
      expect(revoked.flagged).toBe(true);
      expect(revoked.rewards.find((r) => r.rewardKey === r1.redemption.reward.rewardKey)?.state).toBe('cancelled');
      expect(revoked.rewards.find((r) => r.rewardKey === p1.redemption.reward.rewardKey)?.state).toBe('cancelled');

      await expect(
        vouchers.redeem({
          voucherId: full.id,
          amount: '10',
          sequence: 2,
          accountId: ABUSER,
          forwarded: { 'x-intafaced-principal': ABUSER },
        }),
      ).rejects.toMatchObject({ code: 'campaigns.voucher_exceeds_remaining' });
      const mineAfter = await vouchers.mine({ accountId: ABUSER });
      expect(mineAfter.vouchers.find((v) => v.id === full.id)).toMatchObject({ state: 'used', used: '10', remaining: '0' });

      await expect(
        vouchers.redeem({
          voucherId: part.id,
          amount: '5',
          sequence: 2,
          accountId: ABUSER,
          forwarded: { 'x-intafaced-principal': ABUSER },
        }),
      ).rejects.toMatchObject({ code: 'campaigns.voucher_exceeds_remaining' });
      expect(mineAfter.vouchers.find((v) => v.id === part.id)).toMatchObject({ state: 'partially_used', used: '6', remaining: '4' });

      const intents = await db.sql<{ reward_key: string; state: string }[]>`
        SELECT reward_key, state FROM campaigns.reward_intents WHERE account_id = ${ABUSER} ORDER BY reward_key`;
      expect(intents.every((i) => i.state === 'cancelled')).toBe(true);
      expect(await payer.pass()).toEqual({ sent: 0, paid: 0 });
      expect(world.transfers).toEqual([]);
      await invariant();
    });

    it('a fee-rebate accrual cancelled by a risk revocation still counts against the coupon face value (#12638)', async () => {
      const now = () => clock ?? new Date();
      const rebateCampaign = await campaigns.create({
        definition: {
          name: `TEST risk fee rebate ${(names += 1)}`,
          type: 'voucher',
          rules: 'TEST rules',
          startsAt: new Date(now().getTime() - HOUR).toISOString(),
          endsAt: new Date(now().getTime() + 30 * 24 * HOUR).toISOString(),
          participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
          budget: { asset: 'USDC', limit: '100' },
          limits: { perCustomer: { count: 100, periodSeconds: 86_400 }, totalRedemptions: null },
          reward: { asset: 'USDC', amount: '10' },
          vouchers: {
            claimBy: new Date(now().getTime() + 24 * HOUR).toISOString(),
            useBy: new Date(now().getTime() + 48 * HOUR).toISOString(),
            feeRebate: { rebateBps: 10_000, delaySeconds: 3600 },
          },
        },
        actor: A,
      });
      await campaigns.transition({ id: rebateCampaign.id, action: 'submit', revision: 1, actor: A });
      await campaigns.transition({ id: rebateCampaign.id, action: 'approve', revision: 1, actor: B });
      await campaigns.transition({ id: rebateCampaign.id, action: 'activate', revision: 1, actor: A });
      await campaigns.issueVoucher({ campaignId: rebateCampaign.id, code: 'TEST-REV-REBATE', actor: A });

      const vouchers = new VoucherService({
        sql: db.sql,
        participants,
        campaigns,
        saga,
        attemptLimits: () => ({ perAccount: 100, perAddress: 100, windowSeconds: 3600 }),
        now,
      });
      await risk.recordSignal({ kind: 'device', subject: 'device:TEST-12638-rebate', accountIds: [ABUSER] }, A);
      const coupon = await vouchers.claim({ code: 'TEST-REV-REBATE', accountId: ABUSER, source: '203.0.113.11' });

      const fills: { fillId: string; builderFee: string; filledAt: string }[] = [
        { fillId: 'fill-1', builderFee: '6', filledAt: new Date(now().getTime() + 1000).toISOString() },
      ];
      const rebates = new FeeRebateService({
        sql: db.sql,
        saga,
        payDecimals: 6,
        now,
        fills: {
          ourFills: async () => ({
            venueId: VENUE,
            asOf: now().toISOString(),
            fills: fills.map((f) => ({
              venueAccount: WALLET_OF[ABUSER]!,
              fillId: f.fillId,
              symbol: 'BTC/USDC',
              quoteAsset: 'USDC',
              feeAsset: 'USDC',
              notional: '1000',
              builderFee: f.builderFee,
              filledAt: f.filledAt,
            })),
          }),
        },
      });

      const first = await rebates.accrueFor(ABUSER, new Date(now().getTime() - HOUR));
      expect(first).toHaveLength(1);
      expect((await rowOf(first[0]!)).state).toBe('owed');

      await risk.revoke({ accountId: ABUSER, reason: 'TEST rebate abuse', actor: A });
      expect((await rowOf(first[0]!)).state).toBe('cancelled');
      expect((await vouchers.mine({ accountId: ABUSER })).vouchers.find((v) => v.id === coupon.id)).toMatchObject({
        state: 'partially_used',
        used: '6',
        remaining: '4',
      });

      fills.push({ fillId: 'fill-2', builderFee: '10', filledAt: new Date(now().getTime() + 2000).toISOString() });
      const second = await rebates.accrueFor(ABUSER, new Date(now().getTime() - HOUR));
      expect(second).toHaveLength(1);
      expect(parseAmount((await rowOf(second[0]!)).amount)).toBe(parseAmount('4'));
      expect((await vouchers.mine({ accountId: ABUSER })).vouchers.find((v) => v.id === coupon.id)).toMatchObject({
        state: 'used',
        used: '10',
        remaining: '0',
      });
      await invariant();
    });
  });
}
