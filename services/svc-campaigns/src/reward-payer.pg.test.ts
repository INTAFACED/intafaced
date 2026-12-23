import { campaignsLedgerOver } from './ledger-client.js';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CUSTODY_LAYER_OFF_CODE,
  LedgerError,
  MemoryLedger,
  movesCustomerBalance,
  ownFundsPlaceAccount,
  parseAmount,
  recipes,
  rewardOwedAccount,
  userAvailable,
  type MemoryLedgerBook,
  type PostRequest,
  type RewardCeiling,
  stampPostAttempts,
} from '@intafaced/ledger-client';
import type { CampaignParticipant } from '@intafaced/contracts';
import type { CampaignDefinitionInput, CampaignTasks } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignService } from './campaigns.js';
import { PAYOUT_UNAVAILABLE, PayoutSaga, ledgerRewardId } from './payouts.js';
import {
  FROZEN,
  NO_WALLET,
  PAYMENT_UNCONFIRMED,
  RewardPayer,
  SEND_UNANSWERED,
  WALLET_SHORT,
  rewardsPaidToWallet,
  unitsOf,
  type RewardChain,
} from './reward-payer.js';
import { TaskService } from './tasks.js';
import { payoutBoard } from './payout-board.js';
import type { VenueDeposit, VenueDepositRead, VenueDepositSource } from './venue-deposits.js';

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
const ME = '00000000-0000-4000-8000-0000000000a1';
const FUNDER = '00000000-0000-4000-8000-0000000000c3';
const BASE_NOW = new Date('2020-06-01T00:00:00.000Z');
const CEILING: RewardCeiling = { perCampaign: parseAmount('15'), total: parseAmount('25') };
const OURS = '0x00000000000000000000000000000000ce510001';
const MY_WALLET = '0x1111111111111111111111111111111111111111';
const WALLET = { walletId: 'test-chain:rewards', address: OURS, tokenDecimals: 6 };
const VENUE = 'test-venue-sim';

const people = new Map<string, CampaignParticipant>();
const participants = { read: async (userId: string) => people.get(userId) ?? null };
const person = (userId: string): CampaignParticipant => ({
  userId,
  accountType: 'individual',
  region: 'DE',
  status: 'active',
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
const definition = (over: Partial<CampaignDefinitionInput> = {}): CampaignDefinitionInput => ({
  name: `TEST paid campaign ${(names += 1)}`,
  type: 'task',
  rules: 'TEST rules',
  startsAt: '2020-01-01T00:00:00.000Z',
  endsAt: '2099-01-01T00:00:00.000Z',
  participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
  budget: { asset: 'USDC', limit: '100' },
  limits: { perCustomer: { count: 100, periodSeconds: 86_400 }, totalRedemptions: null },
  reward: { asset: 'USDC', amount: '10' },
  tasks: STEPS,
  ...over,
});

async function joined(over: Partial<CampaignDefinitionInput> = {}) {
  const s = new CampaignService({ sql: db!.sql, timeZone: () => 'UTC', participants });
  const c = await s.create({ definition: definition(over), actor: A });
  await s.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
  await s.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
  await s.transition({ id: c.id, action: 'activate', revision: 1, actor: A });
  await s.join({ campaignId: c.id, accountId: ME });
  return c;
}

function custodyOff(inner: MemoryLedger) {
  const mode = { frozen: false, loseNextReply: false, posts: [] as string[] };
  const ledger: MemoryLedgerBook = {
    post: async (request: PostRequest) => {
      if (mode.frozen) {
        const frozen = new LedgerError('Ledger posting is frozen: TEST freeze', 'ledger.frozen');
        stampPostAttempts(frozen, 1);
        throw frozen;
      }
      if (movesCustomerBalance(request.entries)) throw new LedgerError('custody layer off', CUSTODY_LAYER_OFF_CODE);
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
  const pending: { hash: string; from: string; to: string; units: bigint }[] = [];
  const mode = { throwAfterTaking: false, revertNext: false, holdNext: false, reverted: new Set<string>() };
  let block = 1n;
  let taken = 0;
  const mine = () => {
    for (const t of pending.splice(0)) {
      block += 1n;
      balances.set(t.from, (balances.get(t.from) ?? 0n) - t.units);
      balances.set(t.to, (balances.get(t.to) ?? 0n) + t.units);
      transfers.push({ ...t, block });
    }
  };
  const chain: RewardChain = {
    head: async () => block,
    holds: async (from) => balances.get(from) ?? 0n,
    async send(from, to, units) {
      const have = balances.get(from) ?? 0n;
      if (have < units) throw new Error('TEST chain: transfer amount exceeds balance');
      const hash = `0x${(taken += 1).toString(16).padStart(64, 'a')}`;
      if (mode.holdNext) {
        mode.holdNext = false;
        pending.push({ hash, from, to, units });
        if (mode.throwAfterTaking) {
          mode.throwAfterTaking = false;
          throw new Error('TEST chain: the answer was lost after the node took it');
        }
        return hash;
      }
      block += 1n;
      if (mode.revertNext) {
        mode.revertNext = false;
        mode.reverted.add(hash);
        return hash;
      }
      balances.set(from, have - units);
      balances.set(to, (balances.get(to) ?? 0n) + units);
      transfers.push({ hash, from, to, units, block });
      if (mode.throwAfterTaking) {
        mode.throwAfterTaking = false;
        throw new Error('TEST chain: the answer was lost after the node took it');
      }
      return hash;
    },
    receipt: async (hash) => (mode.reverted.has(hash) ? false : transfers.some((t) => t.hash === hash) ? true : null),
    networkFee: async (hash) => (transfers.some((t) => t.hash === hash) ? 21_000n * 2_000_000_000n : null),
    find: async (from, to, units, fromBlock) =>
      transfers.filter((t) => t.from === from && t.to === to && t.units === units && t.block >= fromBlock).map((t) => t.hash),
  };
  return { chain, balances, transfers, pending, mode, mine };
}

let book: MemoryLedger;
let wire: ReturnType<typeof custodyOff>;
let world: ReturnType<typeof testChain>;
let tasks: TaskService;
let payer: RewardPayer;
let posting: boolean | null;
let clock: Date | null;
let connected: string[] | null;

let venue = new Map<string, VenueDepositRead['deposits']>();
const wallets: VenueDepositSource = {
  wallets: async (forwarded) => (Object.keys(forwarded).length > 0 ? connected : null),
  deposits: async (owner) => {
    const list = venue.get(owner);
    return list ? { venueId: VENUE, asOf: (clock ?? BASE_NOW).toISOString(), deposits: list } : null;
  },
};
const FORWARDED = { 'x-intafaced-principal': 'TEST' };

let seeds = 0;
async function seed(engine: string, wallet: string) {
  const ref = `seed-${(seeds += 1)}`;
  await book.post(recipes.deposit({ userId: FUNDER, assetId: 'USDC', amount: parseAmount(engine), rail: 'test', railRef: ref }));
  await book.post(
    recipes.feeCharge({ chargeId: ref, userId: FUNDER, module: 'trade', mode: 'asset', assetId: 'USDC', amount: parseAmount(engine) }),
  );
  await book.post(recipes.sweepFeesToRewards({ windowId: ref, sourceModule: 'trade', assetId: 'USDC', amount: parseAmount(engine) }));
  await fundWallet(wallet);
}
async function fundWallet(amount: string) {
  const ref = `move-${(seeds += 1)}`;
  const a = parseAmount(amount);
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

async function complete(campaignId: string, accountId = ME) {
  await db!.sql`
    INSERT INTO campaigns.task_completions (campaign_id, account_id, completed_at) VALUES (${campaignId}, ${accountId}, now())
    ON CONFLICT DO NOTHING`;
}

async function claimed(over: Partial<CampaignDefinitionInput> = {}) {
  const c = await joined(over);
  await complete(c.id);
  return (await tasks.claim({ campaignId: c.id, accountId: ME, forwarded: FORWARDED })).reward;
}

const recordOf = async (key: string) => (await tasks.myRewards({ accountId: ME })).rewards.find((r) => r.rewardKey === key)!;
const ourPlace = async () =>
  (await book.balance(ownFundsPlaceAccount({ kind: 'treasury-wallet', walletId: WALLET.walletId }, 'USDC'))).amount;

async function reconciles(funded: string) {
  const rows = await db!.sql<{ reward_key: string; campaign_id: string; amount: string; state: string; pay_to_wallet: string | null }[]>`
    SELECT reward_key, campaign_id, amount::text AS amount, state, pay_to_wallet FROM campaigns.reward_intents`;
  let paidUnits = 0n;
  for (const r of rows) {
    const key = ledgerRewardId(r.campaign_id, r.reward_key);
    const amount = parseAmount(r.amount);
    expect((await book.balance(rewardOwedAccount(key))).amount, r.reward_key).toBe(r.state === 'owed' ? amount : 0n);
    const [payment] = await db!.sql<{ chain_tx: string | null; paid_tx_id: string | null }[]>`
      SELECT chain_tx, paid_tx_id FROM campaigns.reward_payments WHERE reward_key = ${r.reward_key}`;
    const sent = world.transfers.filter((t) => t.hash === payment?.chain_tx);
    if (r.state === 'paid') {
      expect(sent, r.reward_key).toEqual([expect.objectContaining({ from: OURS, to: r.pay_to_wallet, units: unitsOf(amount, 6) })]);
      const booked = await book.getTxByKey(`campaigns:reward-paid:${sent[0]!.hash}`);
      expect(booked?.id, r.reward_key).toBe(payment!.paid_tx_id);
      expect(booked?.meta).toMatchObject({ rewardId: key, toWallet: r.pay_to_wallet });
      paidUnits += sent[0]!.units;
    } else {
      expect(sent, r.reward_key).toEqual([]);
    }
  }
  const bookings = [...new Set(wire.mode.posts.filter((k) => k.startsWith('campaigns:reward-paid:')))];
  expect(bookings.sort()).toEqual(
    world.transfers
      .filter((t) => t.from === OURS)
      .map((t) => `campaigns:reward-paid:${t.hash}`)
      .sort(),
  );
  expect(world.transfers.filter((t) => t.from === OURS).reduce((n, t) => n + t.units, 0n)).toBe(paidUnits);
  expect(-(await ourPlace())).toBe(parseAmount(funded) - paidUnits * 10n ** 12n);
  expect((await book.balance(userAvailable(ME, 'USDC'))).amount).toBe(0n);
  expect(book.reconcile()).toEqual({ ok: true });
}

if (!db) {
  describe.skip('reward payments (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  describe('paying owed rewards to the customer wallet (Postgres)', () => {
    beforeEach(async () => {
      await db.sql`TRUNCATE campaigns.reward_payments, campaigns.redemption_attempts, campaigns.reward_intents,
        campaigns.welcome_events, campaigns.welcome_accounts,
        campaigns.task_progress, campaigns.task_completions, campaigns.pot_fundings, campaigns.participations,
        campaigns.eligibility_reviews, campaigns.audit_log, campaigns.campaigns CASCADE`;
      people.clear();
      people.set(ME, person(ME));
      book = new MemoryLedger();
      wire = custodyOff(book);
      world = testChain();
      posting = true;
      clock = null;
      connected = [MY_WALLET];
      venue = new Map();
      const saga = new PayoutSaga({
        sql: db.sql,
        ledger: campaignsLedgerOver(wire.ledger),
        reconcileAfterSeconds: 1,
        rewardCeiling: CEILING,
      });
      tasks = new TaskService({
        sql: db.sql,
        participants,
        saga,
        markets: null,
        timeZone: () => 'UTC',
        rollbackWindowSeconds: 86_400,
        venueDeposits: wallets,
        rewardsPaidTo: rewardsPaidToWallet(db.sql),
        now: () => clock ?? BASE_NOW,
      });
      payer = new RewardPayer({
        sql: db.sql,
        ledger: campaignsLedgerOver(wire.ledger),
        chain: world.chain,
        wallet: WALLET,
        postingEnabled: async () => posting,
        now: () => clock ?? BASE_NOW,
      });
    });

    it('a deposit step ticks once from the venue’s record of a deposit after the join; read again, or reported again, nothing changes (J-campaigns-02 #1)', async () => {
      const DEPOSIT_STEPS: CampaignTasks = {
        ...STEPS,
        steps: [
          { title: 'TEST deposit USDC', event: 'pay.deposit', market: null, side: null, count: 1, streakDays: null },
          { title: 'TEST buy BTC', event: 'trade.fill', market: null, side: 'buy', count: 1, streakDays: null },
        ],
      };
      const c = await joined({ tasks: DEPOSIT_STEPS });
      const read = () => tasks.progress({ campaignId: c.id, accountId: ME, forwarded: FORWARDED });
      expect(await read()).toMatchObject({ completed: 0, deposit: { source: 'unread', asOf: null } });
      expect((await tasks.progress({ campaignId: c.id, accountId: ME })).deposit).toEqual({ source: 'unread', asOf: null });
      connected = [];
      expect((await read()).deposit).toEqual({ source: 'no_wallet', asOf: null });
      connected = [MY_WALLET];
      const [member] = await db.sql<{ created_at: Date }[]>`SELECT created_at FROM campaigns.participations WHERE campaign_id = ${c.id}`;
      const before = new Date(member!.created_at.getTime() - 60_000).toISOString();
      const after = new Date(member!.created_at.getTime() + 1_000).toISOString();
      venue.set(MY_WALLET, [
        { depositRef: '0xold:0', asset: 'USDC', amount: '25', status: 'credited', seenAt: before },
        { depositRef: '0xwait:0', asset: 'USDC', amount: '25', status: 'confirming', seenAt: after },
        { depositRef: '0xeth:0', asset: 'ETH', amount: '1', status: 'credited', seenAt: after },
      ]);
      const none = await read();
      expect(none.deposit?.source).toBe('read');
      expect(none.steps.map((st) => st.done)).toEqual([0, 0]);
      venue.get(MY_WALLET)!.push({ depositRef: '0xnew:0', asset: 'USDC', amount: '25', status: 'credited', seenAt: after });
      const done = await read();
      expect(done.steps.map((st) => st.done)).toEqual([1, 0]);
      const events = () => db.sql<{ event_id: string; occurred_at: Date }[]>`
        SELECT event_id, occurred_at FROM campaigns.task_progress WHERE campaign_id = ${c.id} ORDER BY event_id`;
      expect(await events()).toEqual([{ event_id: `venue-deposit:${VENUE}:0xnew:0`, occurred_at: new Date(after) }]);
      venue.get(MY_WALLET)!.push({ depositRef: '0xlater:0', asset: 'USDC', amount: '5', status: 'credited', seenAt: after });
      for (let i = 0; i < 3; i += 1) expect((await read()).steps.map((st) => st.done)).toEqual([1, 0]);
      expect(await events()).toHaveLength(1);
      await tasks.onFill({ fillId: 'fill-deposit-1', userId: ME, marketId: 'm', side: 'buy', ts: after });
      expect((await read()).completed).toBe(2);
      expect(await events()).toHaveLength(2);
      const s = new CampaignService({ sql: db.sql, timeZone: () => 'UTC', participants });
      const bad = (step: Partial<CampaignTasks['steps'][number]>) =>
        s.create({ definition: definition({ tasks: { ...STEPS, steps: [{ ...DEPOSIT_STEPS.steps[0]!, ...step }] } }), actor: A }).then(
          () => 'made',
          (e: { code?: string }) => e.code,
        );
      expect(await bad({ count: 2 })).toBe('campaigns.tasks_invalid');
      expect(await bad({ side: 'buy' })).toBe('campaigns.tasks_invalid');
      expect(await bad({ market: 'BTC/USDT' })).toBe('campaigns.tasks_invalid');
    });

    it('reward money we paid a wallet, deposited back, does not tick a deposit step', async () => {
      await seed('50', '20');
      const reward = await claimed();
      expect(await payer.pass()).toEqual({ sent: 1, paid: 1 });
      expect((await recordOf(reward.rewardKey)).state).toBe('paid');
      const c = await joined({
        tasks: {
          ...STEPS,
          steps: [{ title: 'TEST deposit USDC', event: 'pay.deposit', market: null, side: null, count: 1, streakDays: null }],
        },
      });
      const read = () => tasks.progress({ campaignId: c.id, accountId: ME, forwarded: FORWARDED });
      const after = '2040-01-01T00:00:01.000Z';
      venue.set(MY_WALLET, [{ depositRef: '0xback:0', asset: 'USDC', amount: '10', status: 'credited', seenAt: after }]);
      expect((await read()).completed).toBe(0);
      venue.get(MY_WALLET)!.push({ depositRef: '0xmine:0', asset: 'USDC', amount: '1', status: 'credited', seenAt: after });
      expect((await read()).completed).toBe(1);
      await reconciles('20');
    });

    it('the budget reservation moves to spent once; reserved, spent and left add up to the limit exactly; the rollback window closes at the payment; the network fee is ours', async () => {
      await seed('50', '20');
      const c = await joined({ budget: { asset: 'USDC', limit: '100.000000000000000001' } });
      const read = () => tasks.progress({ campaignId: c.id, accountId: ME, forwarded: FORWARDED });
      expect((await read()).budget).toEqual({
        asset: 'USDC',
        limit: '100.000000000000000001',
        reserved: '0',
        spent: '0',
        left: '100.000000000000000001',
      });
      await complete(c.id);
      const owed = (await tasks.claim({ campaignId: c.id, accountId: ME, forwarded: FORWARDED })).reward;
      expect(owed.state).toBe('owed');
      expect((await read()).budget).toMatchObject({ reserved: '10', spent: '0', left: '90.000000000000000001' });
      expect(owed.rollback).toMatchObject({ closesOn: 'payment', windowSeconds: 86_400 });
      expect(Date.parse(owed.rollback.closesAt!)).toBe(Date.parse(owed.owed!.at) + 86_400_000);
      expect(await payer.pass()).toEqual({ sent: 1, paid: 1 });
      await payer.pass();
      const paid = (await read()).reward!;
      expect(paid.state).toBe('paid');
      expect((await read()).budget).toMatchObject({ reserved: '0', spent: '10', left: '90.000000000000000001' });
      expect(paid.rollback).toMatchObject({ closesOn: 'payment', closesAt: paid.payout!.at });
      expect(paid.payout!.networkFee).toEqual({ asset: 'ETH', amount: '0.000042', paidBy: 'intafaced' });
      expect(world.balances.get(MY_WALLET)).toBe(10_000_000n);
      expect(wire.mode.posts.filter((k) => k.startsWith('campaigns:owe:'))).toHaveLength(1);
      expect(new Set(wire.mode.posts.filter((k) => k.startsWith('campaigns:reward-paid:'))).size).toBe(1);
      await reconciles('20');
    });

    // Catches: an owed reward stops counting until it is sent, so the next claim takes the campaign past its budget.
    it('an owed reward holds its budget before and after it is paid: the next person is refused', async () => {
      await seed('50', '20');
      const c = await joined({ budget: { asset: 'USDC', limit: '10' } });
      people.set(FUNDER, person(FUNDER));
      const s = new CampaignService({ sql: db.sql, timeZone: () => 'UTC', participants });
      await s.join({ campaignId: c.id, accountId: FUNDER });
      await complete(c.id);
      await complete(c.id, FUNDER);
      const next = () => tasks.claim({ campaignId: c.id, accountId: FUNDER, forwarded: FORWARDED });
      expect((await tasks.claim({ campaignId: c.id, accountId: ME, forwarded: FORWARDED })).reward.state).toBe('owed');
      await expect(next()).rejects.toMatchObject({ code: 'campaigns.budget_exhausted' });
      expect(await payer.pass()).toEqual({ sent: 1, paid: 1 });
      await expect(next()).rejects.toMatchObject({ code: 'campaigns.budget_exhausted' });
    });

    // Catches: a reward written just before the service stopped is never picked up again, so somebody is promised what nobody pays.
    it('a reward written when the service stopped is owed and paid once after it starts again', async () => {
      await seed('50', '20');
      const c = await joined();
      await complete(c.id);
      const claim = () => tasks.claim({ campaignId: c.id, accountId: ME, forwarded: FORWARDED });
      vi.spyOn(PayoutSaga.prototype, 'attempt').mockRejectedValueOnce(new Error('TEST stopped'));
      await expect(claim()).rejects.toThrow('TEST stopped');
      expect((await claim()).reward.state).toBe('qualified');
      const started = new PayoutSaga({
        sql: db.sql,
        ledger: campaignsLedgerOver(wire.ledger),
        reconcileAfterSeconds: 1,
        rewardCeiling: CEILING,
      });
      await started.reconcile();
      await started.reconcile();
      expect((await claim()).reward.state).toBe('owed');
      expect(await payer.pass()).toEqual({ sent: 1, paid: 1 });
      expect(await payer.pass()).toEqual({ sent: 0, paid: 0 });
      expect((await claim()).reward.state).toBe('paid');
      await reconciles('20');
    });

    it('pays an owed reward once to the wallet connected at its claim, books it under its chain transaction, and it reads paid', async () => {
      await seed('50', '20');
      const reward = await claimed();
      expect(reward).toMatchObject({ state: 'owed', reason: PAYOUT_UNAVAILABLE, payout: null });
      expect(await payer.pass()).toEqual({ sent: 1, paid: 1 });
      const paid = await recordOf(reward.rewardKey);
      expect(paid).toMatchObject({ state: 'paid', status: 'paid', reason: null, payout: { toWallet: MY_WALLET } });
      expect(paid.payout!.chainTx).toBe(world.transfers[0]!.hash);
      expect(paid.ledgerTxId).toBeTruthy();
      expect(paid.attempts.filter((a) => a.outcome === 'paid')).toHaveLength(1);
      expect(world.balances.get(MY_WALLET)).toBe(10_000_000n);
      expect(await payer.pass()).toEqual({ sent: 0, paid: 0 });
      expect((await tasks.myRewards({ accountId: ME })).totals).toEqual([{ status: 'paid', asset: 'USDC', amount: '10', count: 1 }]);
      await reconciles('20');
    });

    it('counts what we paid a wallet from our payout records: every payment that left or may have left, never a failed one', async () => {
      await seed('50', '40');
      const paidTo = rewardsPaidToWallet(db.sql);
      expect(await paidTo(MY_WALLET)).toBe(0n);
      await claimed();
      expect(await payer.pass()).toEqual({ sent: 1, paid: 1 });
      expect(await paidTo(MY_WALLET.toUpperCase().replace('0X', '0x'))).toBe(parseAmount('10'));
      expect(await paidTo('0x2222222222222222222222222222222222222222')).toBe(0n);
      world.mode.revertNext = true;
      await claimed();
      await payer.pass();
      const states = await db.sql<{ state: string }[]>`SELECT state FROM campaigns.reward_payments ORDER BY created_at`;
      expect(states.map((r) => r.state)).toEqual(['booked', 'failed']);
      expect(await paidTo(MY_WALLET)).toBe(parseAmount('10'));
      await reconciles('40');
    });

    it('a welcome reward is refused once its window closed, owed at its claim, paid once to the wallet connected then, and that money deposited back never ticks the deposit task (J-campaigns-04 #3 #4)', async () => {
      await seed('50', '20');
      const usdc = (amount: string) => ({ asset: 'USDC', amount });
      const s = new CampaignService({ sql: db.sql, timeZone: () => 'UTC', participants });
      const c = await s.create({
        definition: definition({
          type: 'welcome',
          reward: undefined,
          tasks: {
            steps: [
              { title: 'TEST verify', event: 'identity.verified', market: null, side: null, count: 1, streakDays: null, reward: usdc('5') },
              { title: 'TEST deposit', event: 'pay.deposit', market: null, side: null, count: 1, streakDays: null, reward: usdc('2') },
            ],
            claimWindowSeconds: null,
            holdSeconds: 0,
            lock: null,
            kycGate: 'none',
            welcomeWindowSeconds: 7 * 24 * 3600,
          },
        }),
        actor: A,
      });
      await s.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
      await s.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
      await s.transition({ id: c.id, action: 'activate', revision: 1, actor: A });
      let venue: VenueDeposit[] = [];
      const welcome = new TaskService({
        sql: db.sql,
        participants,
        saga: new PayoutSaga({ sql: db.sql, ledger: campaignsLedgerOver(wire.ledger), reconcileAfterSeconds: 1, rewardCeiling: CEILING }),
        markets: null,
        timeZone: () => 'UTC',
        rollbackWindowSeconds: 86_400,
        now: () => new Date('2040-01-01T00:00:00.000Z'),
        venueDeposits: { ...wallets, deposits: async () => ({ venueId: VENUE, asOf: '2040-01-01T00:00:00.000Z', deposits: venue }) },
        rewardsPaidTo: rewardsPaidToWallet(db.sql),
      });
      await welcome.onSignUp({ userId: ME, eventId: `user.created:${ME}`, at: '2039-12-31T23:59:00.000Z' });
      await welcome.onWelcomeEvent({ userId: ME, event: 'identity.verified', eventId: 'kyc-1', at: '2040-01-01T00:00:00.000Z' });

      const late = '00000000-0000-4000-8000-0000000000a2';
      people.set(late, person(late));
      await welcome.onSignUp({ userId: late, eventId: `user.created:${late}`, at: '2039-12-24T00:00:00.000Z' });
      await welcome.onWelcomeEvent({ userId: late, event: 'identity.verified', eventId: 'kyc-late', at: '2039-12-25T00:00:00.000Z' });
      await expect(welcome.welcomeClaim({ accountId: late, event: 'identity.verified', forwarded: FORWARDED })).rejects.toMatchObject({
        code: 'campaigns.claim_expired',
      });
      expect(await db.sql`SELECT 1 FROM campaigns.reward_intents WHERE account_id = ${late}`).toHaveLength(0);

      const claim = await welcome.welcomeClaim({ accountId: ME, event: 'identity.verified', forwarded: FORWARDED });
      expect(claim).toMatchObject({ created: true, reward: { state: 'owed', amount: '5', owed: { txId: expect.any(String) } } });
      const [intent] = await db.sql<{ pay_to_wallet: string }[]>`
        SELECT pay_to_wallet FROM campaigns.reward_intents WHERE reward_key = ${claim.reward.rewardKey}`;
      expect(intent!.pay_to_wallet).toBe(MY_WALLET);
      expect(await payer.pass()).toEqual({ sent: 1, paid: 1 });
      const again = await welcome.welcomeClaim({ accountId: ME, event: 'identity.verified', forwarded: FORWARDED });
      expect(again).toMatchObject({ created: false, reward: { rewardKey: claim.reward.rewardKey, state: 'paid' } });
      expect(again.reward.payout).toEqual({
        chainTx: world.transfers[0]!.hash,
        toWallet: MY_WALLET,
        at: expect.any(String),
        networkFee: { asset: 'ETH', amount: '0.000042', paidBy: 'intafaced' },
      });
      expect(await payer.pass()).toEqual({ sent: 0, paid: 0 });
      expect(world.balances.get(MY_WALLET)).toBe(5_000_000n);

      venue = [{ depositRef: '84532:0xback:0', asset: 'USDC', amount: '5', status: 'credited', seenAt: '2040-01-01T00:00:01.000Z' }];
      const list = await welcome.welcomeChecklist({ accountId: ME, forwarded: FORWARDED });
      expect(list.deposit).toMatchObject({ source: 'read' });
      expect(list.tasks.find((t) => t.event === 'pay.deposit')).toMatchObject({ state: 'open', doneAt: null, record: null });
      await expect(welcome.welcomeClaim({ accountId: ME, event: 'pay.deposit', forwarded: FORWARDED })).rejects.toMatchObject({
        code: 'campaigns.tasks_incomplete',
      });
      expect(await db.sql`SELECT 1 FROM campaigns.welcome_events WHERE account_id = ${ME} AND event = 'pay.deposit'`).toHaveLength(0);
      const own = '2040-01-01T00:00:02.000Z';
      venue = [...venue, { depositRef: '84532:0xown:0', asset: 'USDC', amount: '1', status: 'credited', seenAt: own }];
      const ticked = await welcome.welcomeChecklist({ accountId: ME, forwarded: FORWARDED });
      expect(ticked.tasks.find((t) => t.event === 'pay.deposit')).toMatchObject({ state: 'done', doneAt: own });
      await reconciles('20');
    });

    it('sends nothing under the posting freeze: it stays owed with reason ledger.frozen, logged once, and is paid once after it lifts', async () => {
      await seed('50', '20');
      const reward = await claimed();
      posting = false;
      await payer.pass();
      await payer.pass();
      const held = await recordOf(reward.rewardKey);
      expect(held).toMatchObject({ state: 'owed', reason: FROZEN, payout: null });
      expect(held.attempts.filter((a) => a.outcome === 'refused')).toEqual([expect.objectContaining({ reason: FROZEN })]);
      expect(world.transfers).toEqual([]);
      posting = null;
      expect(await payer.pass()).toEqual({ sent: 0, paid: 0 });
      posting = true;
      expect(await payer.pass()).toEqual({ sent: 1, paid: 1 });
      expect(await recordOf(reward.rewardKey)).toMatchObject({ state: 'paid', reason: null });
      await reconciles('20');
    });

    it('waits, owed, while our wallet cannot cover it, and pays once it can', async () => {
      await seed('50', '4');
      const reward = await claimed();
      await payer.pass();
      expect(await recordOf(reward.rewardKey)).toMatchObject({ state: 'owed', reason: WALLET_SHORT });
      expect(world.transfers).toEqual([]);
      await fundWallet('6');
      await payer.pass();
      expect(await recordOf(reward.rewardKey)).toMatchObject({ state: 'paid' });
      await reconciles('10');
    });

    it('waits for a connected wallet: none at the claim and nothing is sent; one connected later is recorded on the next read and paid', async () => {
      await seed('50', '20');
      connected = [];
      const reward = await claimed();
      await payer.pass();
      expect(await recordOf(reward.rewardKey)).toMatchObject({ state: 'owed', reason: NO_WALLET });
      expect(world.transfers).toEqual([]);
      connected = [MY_WALLET];
      await tasks.myRewards({ accountId: ME, forwarded: FORWARDED });
      await payer.pass();
      expect(await recordOf(reward.rewardKey)).toMatchObject({ state: 'paid', payout: { toWallet: MY_WALLET } });
      connected = ['0x2222222222222222222222222222222222222222'];
      await tasks.myRewards({ accountId: ME, forwarded: FORWARDED });
      expect((await recordOf(reward.rewardKey)).payout?.toWallet).toBe(MY_WALLET);
      await reconciles('20');
    });

    it('pays a held reward only once its hold ends with the account active', async () => {
      await seed('50', '20');
      const reward = await claimed({ tasks: { ...STEPS, holdSeconds: 3600 } });
      await payer.pass();
      expect(world.transfers).toEqual([]);
      expect(await recordOf(reward.rewardKey)).toMatchObject({ state: 'owed', status: 'on_hold' });
      clock = new Date('2090-01-01T00:00:00.000Z');
      await tasks.releaseHolds();
      await payer.pass();
      expect(await recordOf(reward.rewardKey)).toMatchObject({ state: 'paid' });
      await reconciles('20');
    });

    it('a send whose answer was lost after the chain took it is found on the chain, never sent again, and paid once', async () => {
      await seed('50', '20');
      const reward = await claimed();
      world.mode.throwAfterTaking = true;
      expect(await payer.pass()).toEqual({ sent: 1, paid: 1 });
      expect(world.transfers).toHaveLength(1);
      expect(await recordOf(reward.rewardKey)).toMatchObject({ state: 'paid', payout: { chainTx: world.transfers[0]!.hash } });
      await payer.pass();
      expect(world.transfers).toHaveLength(1);
      await reconciles('20');
    });

    it('never books one reward on another’s transfer: a second send of the same amount to the same wallet waits while the first is unknown (#9994)', async () => {
      await seed('50', '20');
      const missed = await claimed();
      const send = world.chain.send;
      world.chain.send = async () => {
        throw new Error('TEST: the node did not take the transfer');
      };
      try {
        await payer.pass();
      } finally {
        world.chain.send = send;
      }

      const later = await claimed();
      world.mode.throwAfterTaking = true;
      await payer.pass();
      await payer.pass();

      expect(await recordOf(missed.rewardKey)).toMatchObject({ state: 'owed', payout: null });
      expect(await recordOf(later.rewardKey)).toMatchObject({
        state: 'owed',
        reason: 'campaigns.reward_waits_on_unknown_payment',
        payout: null,
      });
      expect(world.transfers.filter((t) => t.to === MY_WALLET)).toEqual([]);
      await reconciles('20');
    });

    it('a send of the same amount to the same wallet goes once the earlier unknown one is found on the chain, and each is booked on its own transfer (#9994)', async () => {
      await seed('50', '20');
      const first = await claimed();
      world.mode.holdNext = true;
      world.mode.throwAfterTaking = true;
      await payer.pass();
      const second = await claimed();
      await payer.pass();
      expect(world.pending).toHaveLength(1);
      expect(world.transfers).toEqual([]);
      expect(await recordOf(second.rewardKey)).toMatchObject({ state: 'owed', reason: 'campaigns.reward_waits_on_unknown_payment' });

      world.mine();
      await payer.pass();
      await payer.pass();
      expect(world.transfers).toHaveLength(2);
      expect(await recordOf(first.rewardKey)).toMatchObject({ state: 'paid', payout: { chainTx: world.transfers[0]!.hash } });
      expect(await recordOf(second.rewardKey)).toMatchObject({ state: 'paid', payout: { chainTx: world.transfers[1]!.hash } });
      await reconciles('20');
    });

    it('the payout board shows each intent where it stands, with its keys, its ledger transactions and its chain transaction (J-campaigns-19 #1 #2)', async () => {
      await seed('20', '20');
      const r3 = { reward: { asset: 'USDC', amount: '3' } };
      world.mode.throwAfterTaking = true;
      const paid = await claimed(r3);
      await payer.pass();
      const send = world.chain.send;
      world.chain.send = async () => {
        throw new Error('TEST chain: the node never took it');
      };
      const sending = await claimed(r3);
      await payer.pass();
      world.chain.send = send;
      world.mode.revertNext = true;
      const failed = await claimed({ reward: { asset: 'USDC', amount: '2' } });
      await payer.pass();
      connected = null;
      const owed = await claimed(r3);
      await payer.pass();
      connected = [MY_WALLET];
      const pending = await claimed({ reward: { asset: 'USDC', amount: '15' } });
      const board = await payoutBoard(db.sql, {});
      const at = (key: string) => board.rows.find((r) => r.rewardKey === key)!;
      expect(board.counts).toEqual({ owed: 1, pending_funding: 1, sending: 1, paid: 1, failed: 1, other: 0 });
      expect(at(paid.rewardKey)).toMatchObject({
        board: 'paid',
        state: 'paid',
        owedTxId: expect.any(String),
        paidTxId: expect.any(String),
        payment: { state: 'booked', toWallet: MY_WALLET, chainTx: world.transfers[0]!.hash },
      });
      expect(at(paid.rewardKey).attempts.map((a) => [a.outcome, a.reason])).toEqual([
        ['qualified', null],
        ['owed', null],
        ['unknown', SEND_UNANSWERED],
        ['paid', null],
      ]);
      expect(world.transfers.filter((t) => t.to === MY_WALLET && t.hash === at(paid.rewardKey).payment!.chainTx)).toHaveLength(1);
      expect(at(paid.rewardKey).paidTxId).toBe((await book.getTxByKey(`campaigns:reward-paid:${world.transfers[0]!.hash}`))!.id);
      expect(at(sending.rewardKey)).toMatchObject({ board: 'sending', state: 'owed', payment: { state: 'sending', chainTx: null } });
      expect(at(failed.rewardKey)).toMatchObject({
        board: 'failed',
        state: 'owed',
        reason: 'campaigns.reward_payment_reverted',
        payment: { state: 'failed', chainTx: expect.stringMatching(/^0x/) },
      });
      expect(at(owed.rewardKey)).toMatchObject({ board: 'owed', state: 'owed', reason: NO_WALLET, payment: null, paidTxId: null });
      expect(at(pending.rewardKey)).toMatchObject({
        board: 'pending_funding',
        state: 'pending_funding',
        reason: 'ledger.insufficient_funds',
        owedTxId: null,
        payment: null,
      });
      const taken = await db.sql`
        UPDATE campaigns.reward_intents SET state = 'posting', attempts = attempts + 1, last_attempt_at = now(), updated_at = now()
        WHERE reward_key = ${pending.rewardKey} AND state = 'pending_funding'`;
      expect(taken.count).toBe(1);
      const retrying = await payoutBoard(db.sql, {});
      expect(retrying.counts).toEqual(board.counts);
      expect(retrying.rows.find((r) => r.rewardKey === pending.rewardKey)).toMatchObject({
        board: 'pending_funding',
        state: 'pending_funding',
        reason: 'ledger.insufficient_funds',
      });
      await db.sql`UPDATE campaigns.reward_intents SET state = 'pending_funding' WHERE reward_key = ${pending.rewardKey}`;
      const one = await payoutBoard(db.sql, { campaignId: owed.campaignId });
      expect(one.rows.map((r) => r.rewardKey)).toEqual([owed.rewardKey]);
      expect(one.counts).toEqual({ owed: 1, pending_funding: 0, sending: 0, paid: 0, failed: 0, other: 0 });
      await reconciles('20');
    });

    it('a send not found on the chain after the wait is never sent again, stays looked for, and the reward stays owed for a person', async () => {
      await seed('50', '20');
      const reward = await claimed();
      const send = world.chain.send;
      world.chain.send = async () => {
        throw new Error('TEST chain: the node never took it');
      };
      await payer.pass();
      world.chain.send = send;
      expect(await recordOf(reward.rewardKey)).toMatchObject({ state: 'owed' });
      clock = new Date('2090-01-01T00:00:00.000Z');
      await payer.pass();
      await payer.pass();
      expect(world.transfers).toEqual([]);
      const after = await recordOf(reward.rewardKey);
      expect(after).toMatchObject({ state: 'owed', reason: PAYMENT_UNCONFIRMED, payout: null });
      expect(after.attempts.filter((a) => a.reason === PAYMENT_UNCONFIRMED)).toHaveLength(1);
      const [payment] = await db!.sql<{ state: string; chain_tx: string | null }[]>`
        SELECT state, chain_tx FROM campaigns.reward_payments WHERE reward_key = ${reward.rewardKey}`;
      expect(payment).toEqual({ state: 'sending', chain_tx: null });
      await reconciles('20');
    });

    it('a send the node took, whose answer was lost and which is mined after the wait, is booked once it lands, never left as not taken', async () => {
      await seed('50', '20');
      const reward = await claimed();
      world.mode.holdNext = true;
      world.mode.throwAfterTaking = true;
      expect(await payer.pass()).toEqual({ sent: 1, paid: 0 });
      expect(world.pending).toHaveLength(1);
      clock = new Date('2090-01-01T00:00:00.000Z');
      await payer.pass();
      world.mine();
      await payer.pass();
      await payer.pass();
      expect(world.transfers).toHaveLength(1);
      expect(await recordOf(reward.rewardKey)).toMatchObject({ state: 'paid', payout: { chainTx: world.transfers[0]!.hash } });
      await reconciles('20');
    });

    it('a second payer never gives up a payment whose send the first payer still has in flight', async () => {
      await seed('50', '20');
      const reward = await claimed();
      const send = world.chain.send;
      let reached!: () => void;
      const inFlight = new Promise<void>((resolve) => (reached = resolve));
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      world.chain.send = async (from, to, units) => {
        reached();
        await gate;
        return send(from, to, units);
      };
      const first = payer.pass();
      await inFlight;
      world.chain.send = send;
      const second = new RewardPayer({
        sql: db!.sql,
        ledger: campaignsLedgerOver(wire.ledger),
        chain: world.chain,
        wallet: WALLET,
        postingEnabled: async () => posting,
        now: () => new Date('2090-01-01T00:00:00.000Z'),
      });
      await second.pass();
      release();
      await first;
      await payer.pass();
      await second.pass();
      expect(world.transfers).toHaveLength(1);
      expect(await recordOf(reward.rewardKey)).toMatchObject({ state: 'paid', payout: { chainTx: world.transfers[0]!.hash } });
      await reconciles('20');
    });

    it('a lost booking answer leaves it owed and sent; the next pass books the same key once and it reads paid', async () => {
      await seed('50', '20');
      const reward = await claimed();
      wire.mode.loseNextReply = true;
      expect(await payer.pass()).toEqual({ sent: 1, paid: 0 });
      expect(await recordOf(reward.rewardKey)).toMatchObject({ state: 'owed', reason: 'ledger.answer_lost' });
      expect(await payer.pass()).toEqual({ sent: 0, paid: 1 });
      expect(world.transfers).toHaveLength(1);
      expect(await recordOf(reward.rewardKey)).toMatchObject({ state: 'paid', reason: null });
      await reconciles('20');
    });

    it('a booking the ledger refuses (frozen after the send) is booked once after it lifts; nothing is sent twice', async () => {
      await seed('50', '20');
      const reward = await claimed();
      const post = wire.ledger.post;
      let first = true;
      wire.ledger.post = async (request) => {
        if (first && request.idempotencyKey.startsWith('campaigns:reward-paid:')) {
          first = false;
          {
            const frozen = new LedgerError('Ledger posting is frozen: TEST freeze', 'ledger.frozen');
            stampPostAttempts(frozen, 1);
            throw frozen;
          }
        }
        return post(request);
      };
      await payer.pass();
      expect(await recordOf(reward.rewardKey)).toMatchObject({ state: 'owed', reason: FROZEN });
      await payer.pass();
      expect(await recordOf(reward.rewardKey)).toMatchObject({ state: 'paid' });
      expect(world.transfers).toHaveLength(1);
      await reconciles('20');
    });

    it('never pays a reward that is not owed: locked, closed or still open rewards send nothing', async () => {
      await seed('50', '20');
      const open = await claimed({ reward: { asset: 'USDC', amount: '20' }, budget: { asset: 'USDC', limit: '100' } });
      expect(open.state).toBe('pending_retry');
      await payer.pass();
      expect(world.transfers).toEqual([]);
      await reconciles('20');
    });

    it('reaches payable rewards behind a wallet-short reward', async () => {
      await seed('50', '5');
      const tooLarge = await claimed();
      const payable = await claimed({ reward: { asset: 'USDC', amount: '1' } });

      await payer.pass(1);
      await payer.pass(1);

      expect(await recordOf(tooLarge.rewardKey)).toMatchObject({ state: 'owed', reason: WALLET_SHORT });
      expect(await recordOf(payable.rewardKey)).toMatchObject({ state: 'paid' });
    });
  });
}
