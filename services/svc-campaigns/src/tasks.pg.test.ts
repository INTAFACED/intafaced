import { campaignsLedgerOver } from './ledger-client.js';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  LedgerError,
  MemoryLedger,
  campaignLockAccount,
  houseFees,
  parseAmount,
  stampPostAttempts,
  rewardsEngine,
  rewardOwedAccount,
  type MemoryLedgerBook,
  type PostRequest,
} from '@intafaced/ledger-client';
import { bookOwnFees } from '@intafaced/ledger-client/testing/own-fees';
import type { CampaignParticipant } from '@intafaced/contracts';
import { REWARD_STATUS_OF, type CampaignDefinitionInput, type CampaignTasks } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignService } from './campaigns.js';
import { CampaignsError } from './codes.js';
import { PayoutSaga, answerOf, ledgerRewardId } from './payouts.js';
import { type MarketNames } from './markets.js';
import { TaskService, LOCK_FILL_GRACE_SECONDS, drawnOf, limitRefusalOf, rewardKeyOf, type FillEvent } from './tasks.js';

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
const YOU = '00000000-0000-4000-8000-0000000000b2';
const HOUR = 3_600_000;

let people = new Map<string, CampaignParticipant>();
const participants = { read: async (userId: string) => people.get(userId) ?? null };
const person = (userId: string, over: Partial<CampaignParticipant> = {}): CampaignParticipant => ({
  userId,
  accountType: 'individual',
  region: 'DE',
  status: 'active',
  kycTier: 'full',
  ...over,
});

const STEPS: CampaignTasks = {
  steps: [
    { title: 'TEST buy BTC', event: 'trade.fill', market: 'BTC/USDC', side: 'buy', count: 1, streakDays: null },
    { title: 'TEST sell BTC', event: 'trade.fill', market: 'BTC/USDC', side: 'sell', count: 1, streakDays: null },
    { title: 'TEST trade twice', event: 'trade.fill', market: null, side: null, count: 2, streakDays: null },
  ],
  claimWindowSeconds: 3600,
  holdSeconds: 0,
  lock: null,
  kycGate: 'full',
};

const BASE_NOW = Date.parse('2040-01-01T00:00:00.000Z');
let names = 0;
const definition = (over: Partial<CampaignDefinitionInput> = {}): CampaignDefinitionInput => ({
  name: `TEST task campaign ${(names += 1)}`,
  type: 'task',
  rules: 'TEST rules',
  startsAt: new Date(BASE_NOW - HOUR).toISOString(),
  endsAt: new Date(BASE_NOW + 30 * 24 * HOUR).toISOString(),
  participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
  budget: { asset: 'USDC', limit: '100' },
  limits: { perCustomer: { count: 100, periodSeconds: 86_400 }, totalRedemptions: null },
  reward: { asset: 'USDC', amount: '10' },
  tasks: STEPS,
  ...over,
});

const campaigns = () => new CampaignService({ sql: db!.sql, timeZone: () => 'UTC', participants, now: () => clock ?? new Date(BASE_NOW) });

async function live(over: Partial<CampaignDefinitionInput> = {}) {
  const s = campaigns();
  const c = await s.create({ definition: definition(over), actor: A });
  await s.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
  await s.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
  return s.transition({ id: c.id, action: 'activate', revision: 1, actor: A });
}

const BTC_USDC = '0b6f6a8e-4d1c-4f7a-9a31-5c2e7d9b1a01';
const ETH_USDC = '0b6f6a8e-4d1c-4f7a-9a31-5c2e7d9b1a02';
const LISTED: MarketNames = {
  symbolOf: async (id) => ({ [BTC_USDC]: 'BTC/USDC', [ETH_USDC]: 'ETH/USDC' })[id] ?? null,
};

let fills = 0;
// External: A fill counts from its join on (`created_at <= ts`). Postgres stamps the join to the microsecond and a JavaScript time
// has whole milliseconds, so a fill made in the join's own millisecond read as before it, and a step was not counted
// (`expected 1 to be 3` in complete(), most runs on a fast machine). A fill made now is a millisecond after.
const fill = (userId: string, over: Partial<FillEvent> = {}): FillEvent => ({
  fillId: `fill-${(fills += 1)}`,
  userId,
  marketId: BTC_USDC,
  side: 'buy',
  ts: new Date(BASE_NOW + 1).toISOString(),
  ...over,
});

function flaky(inner: MemoryLedger) {
  const mode = { next: 'ok' as 'ok' | 'lose-reply' | 'never-sent' | 'short-after-retry', frozen: false };
  const ledger: MemoryLedgerBook = {
    post: async (request: PostRequest) => {
      if (mode.frozen) {
        const frozen = new LedgerError('Ledger posting is frozen: TEST freeze', 'ledger.frozen');
        stampPostAttempts(frozen, 1);
        throw frozen;
      }
      const now = mode.next;
      mode.next = 'ok';
      if (now === 'never-sent') throw new Error('socket hang up');
      if (now === 'short-after-retry') {
        const short = new LedgerError('TEST short', 'ledger.insufficient_funds');
        stampPostAttempts(short, 3);
        throw short;
      }
      const tx = await inner.post(request);
      if (now === 'lose-reply') throw new Error('reply lost after the post landed');
      return tx;
    },
    balance: (ref) => inner.balance(ref),
    balances: (t, id) => inner.balances(t, id),
    getTx: (id) => inner.getTx(id),
    getTxByKey: (key) => inner.getTxByKey(key),
  };
  return { ledger, mode };
}

let book: MemoryLedger;
let wire: ReturnType<typeof flaky>;
let saga: PayoutSaga;
let tasks: TaskService;
let clock: Date | null = null;

const earnFees = (amount: string) => bookOwnFees(book, { module: 'trade', assetId: 'USDC', amount, ref: `${amount}-${fills}` });

async function fundPot(reference: string, amount: string) {
  await tasks.requestFunding({ reference, sourceModule: 'trade', asset: 'USDC', amount, actor: A });
  return tasks.approveFunding({ reference, actor: B });
}

async function code(p: Promise<unknown>): Promise<string> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(CampaignsError);
  return (err as CampaignsError).code;
}

const owe = (campaignId: string, rewardKey: string) => ledgerRewardId(campaignId, rewardKey);

async function owedTo(userId: string): Promise<bigint> {
  const rows = await db!.sql<{ campaign_id: string; reward_key: string }[]>`
    SELECT campaign_id, reward_key FROM campaigns.reward_intents WHERE account_id = ${userId}`;
  let total = 0n;
  for (const r of rows) total += (await book.balance(rewardOwedAccount(owe(r.campaign_id, r.reward_key)))).amount;
  return total;
}

async function reconciles(potFunded: bigint) {
  const owed = await db!.sql<{ campaign_id: string; amount: string; reward_key: string }[]>`
    SELECT campaign_id, amount::text AS amount, reward_key FROM campaigns.reward_intents WHERE state = 'owed'`;
  let total = 0n;
  for (const r of owed) {
    total += parseAmount(r.amount);
    expect(await book.getTxByKey(`campaigns:owe:${owe(r.campaign_id, r.reward_key)}`)).not.toBeNull();
  }
  expect((await owedTo(ME)) + (await owedTo(YOU))).toBe(total);
  expect((await book.balance(rewardsEngine('USDC'))).amount).toBe(potFunded - total);
}

if (!db) {
  describe.skip('task campaigns (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  describe('task campaigns (Postgres)', () => {
    beforeEach(async () => {
      await db.sql`TRUNCATE campaigns.redemption_attempts, campaigns.reward_intents, campaigns.task_progress,
        campaigns.task_completions, campaigns.pot_fundings, campaigns.participations, campaigns.eligibility_reviews,
        campaigns.audit_log, campaigns.campaigns CASCADE`;
      people = new Map([
        [ME, person(ME)],
        [YOU, person(YOU)],
      ]);
      book = new MemoryLedger();
      wire = flaky(book);
      clock = null;
      saga = new PayoutSaga({
        sql: db.sql,
        ledger: campaignsLedgerOver(wire.ledger),
        reconcileAfterSeconds: 1,
        rewardCeiling: { perCampaign: parseAmount('1000'), total: parseAmount('1000') },
      });
      tasks = new TaskService({
        sql: db.sql,
        participants,
        saga,
        markets: LISTED,
        timeZone: () => 'UTC',
        rollbackWindowSeconds: 86_400,
        now: () => clock ?? new Date(BASE_NOW),
      });
    });

    async function joined(over: Partial<CampaignDefinitionInput> = {}, who = ME) {
      const c = await live(over);
      await campaigns().join({ campaignId: c.id, accountId: who });
      await db!
        .sql`UPDATE campaigns.participations SET created_at = ${new Date(BASE_NOW)} WHERE campaign_id = ${c.id} AND account_id = ${who}`;
      return c;
    }

    async function complete(campaignId: string, who = ME) {
      await tasks.onFill(fill(who, { side: 'buy' }));
      await tasks.onFill(fill(who, { side: 'sell' }));
      const p = await tasks.progress({ campaignId, accountId: who });
      expect(p.completed).toBe(3);
      return p;
    }

    async function reconcileLater() {
      await db!.sql`UPDATE campaigns.reward_intents SET last_attempt_at = now() - interval '1 minute' WHERE last_attempt_at IS NOT NULL`;
      await db!.sql`UPDATE campaigns.pot_fundings SET last_attempt_at = now() - interval '1 minute' WHERE last_attempt_at IS NOT NULL`;
      return saga.reconcile();
    }

    it('refuses a claim before every step is done, and below the verification gate, storing nothing', async () => {
      const c = await joined();
      expect(await code(tasks.claim({ campaignId: c.id, accountId: ME }))).toBe('campaigns.tasks_incomplete');
      await complete(c.id);
      people.set(ME, person(ME, { kycTier: 'basic' }));
      expect(await code(tasks.claim({ campaignId: c.id, accountId: ME }))).toBe('campaigns.kyc_required');
      expect((await db.sql`SELECT count(*)::int AS n FROM campaigns.reward_intents`)[0]!.n).toBe(0);
      people.delete(ME);
      expect(await code(tasks.claim({ campaignId: c.id, accountId: ME }))).toBe('campaigns.participant_unread');
    });

    it('pays once: an unfunded pot waits, the pot is funded by two people, the reconciler pays the same key', async () => {
      const c = await joined();
      await complete(c.id);
      const claimed = await tasks.claim({ campaignId: c.id, accountId: ME });
      expect(claimed.created).toBe(true);
      expect(claimed.reward.state).toBe('pending_funding');
      expect(claimed.reward.reason).toBe('ledger.insufficient_funds');
      expect(claimed.reward.rewardKey).toBe(rewardKeyOf(c.id, ME, 'once'));
      expect((await campaigns().get({ id: c.id, accountId: ME })).budget?.left).toBe('90');

      await earnFees('25');
      expect(await code(tasks.approveFunding({ reference: 'TEST-none', actor: B }))).toBe('campaigns.funding_unknown');
      await tasks.requestFunding({ reference: 'TEST-pot-1', sourceModule: 'trade', asset: 'USDC', amount: '20', actor: A });
      expect(await code(tasks.approveFunding({ reference: 'TEST-pot-1', actor: A }))).toBe('campaigns.second_person_required');
      const funded = await tasks.approveFunding({ reference: 'TEST-pot-1', actor: B });
      expect(funded.state).toBe('posted');
      expect((await book.balance(houseFees('trade', 'USDC'))).amount).toBe(parseAmount('5'));
      expect((await tasks.approveFunding({ reference: 'TEST-pot-1', actor: B })).ledgerTxId).toBe(funded.ledgerTxId);

      await reconcileLater();
      const again = await tasks.claim({ campaignId: c.id, accountId: ME });
      expect(again.created).toBe(false);
      expect(again.reward.state).toBe('owed');
      expect(again.reward.owed?.txId).toBeTruthy();
      expect(again.reward.attempts.map((a) => a.outcome)).toEqual(['qualified', 'refused', 'owed']);
      expect(await owedTo(ME)).toBe(parseAmount('10'));
      await tasks.claim({ campaignId: c.id, accountId: ME });
      await reconcileLater();
      expect(await owedTo(ME)).toBe(parseAmount('10'));
      expect((await campaigns().get({ id: c.id, accountId: ME })).budget?.left).toBe('90');
      await reconciles(parseAmount('20'));
    });

    it('a crash before the post (an intent left qualified or posting) posts once with the same key', async () => {
      const c = await joined();
      await earnFees('10');
      await fundPot('TEST-pot-3', '10');
      await complete(c.id);
      wire.mode.next = 'never-sent';
      expect((await tasks.claim({ campaignId: c.id, accountId: ME })).reward.state).toBe('unknown');
      await db.sql`UPDATE campaigns.reward_intents SET state = 'posting'`;
      await db.sql`UPDATE campaigns.reward_intents SET last_attempt_at = now() - interval '1 minute'`;
      await Promise.all([saga.reconcile(), saga.reconcile()]);
      expect(await owedTo(ME)).toBe(parseAmount('10'));
      await reconciles(parseAmount('10'));
    });

    it('a claim after the window forfeits the reward once and draws nothing on the budget', async () => {
      const c = await joined({ tasks: { ...STEPS, claimWindowSeconds: 60 } });
      await complete(c.id);
      clock = new Date(BASE_NOW + 61_000);
      expect(await code(tasks.claim({ campaignId: c.id, accountId: ME }))).toBe('campaigns.claim_expired');
      const p = await tasks.progress({ campaignId: c.id, accountId: ME });
      expect(p.reward?.state).toBe('forfeited');
      expect(p.reward?.reason).toBe('campaigns.claim_expired');
      const again = await tasks.claim({ campaignId: c.id, accountId: ME });
      expect(again).toMatchObject({ created: false, reward: { state: 'forfeited' } });
      expect((await campaigns().get({ id: c.id, accountId: ME })).budget?.left).toBe('100');
      expect(await owedTo(ME)).toBe(0n);
    });

    it('withholds a held reward whose account is frozen when the hold ends; an unread account stays held', async () => {
      const c = await joined({ tasks: { ...BONUS, holdSeconds: 60 } });
      await earnFees('10');
      await fundPot('TEST-pot-hold-3', '10');
      await complete(c.id);
      const claimed = await tasks.claim({ campaignId: c.id, accountId: ME });
      clock = new Date(new Date(claimed.reward.holdUntil!).getTime() + 1_000);
      people.delete(ME);
      expect(await tasks.releaseHolds()).toBe(0);
      expect((await tasks.progress({ campaignId: c.id, accountId: ME })).reward?.state).toBe('held');
      people.set(ME, person(ME, { status: 'frozen' }));
      expect(await tasks.releaseHolds()).toBe(0);
      const p = await tasks.progress({ campaignId: c.id, accountId: ME });
      expect(p.reward).toMatchObject({ state: 'withheld', reason: 'account.frozen' });
      expect(p.reward!.attempts.map((a) => a.outcome)).toEqual(['held', 'withheld']);
      await reconcileLater();
      expect(await pot(claimed.reward.rewardKey)).toBe(0n);
      people.set(ME, person(ME));
      clock = new Date(BASE_NOW + 2 * HOUR);
      const paid = await tasks.claim({ campaignId: c.id, accountId: ME });
      expect(paid.reward.state).toBe('locked');
      expect(paid.reward.attempts.map((a) => a.outcome)).toEqual(['held', 'withheld', 'qualified', 'locked']);
      await locksReconcile();
    });

    it('a funding approved but never posted (a crash after the approval) is posted by the reconciler', async () => {
      await earnFees('10');
      await tasks.requestFunding({ reference: 'TEST-pot-7', sourceModule: 'trade', asset: 'USDC', amount: '10', actor: A });
      await db!.sql`UPDATE campaigns.pot_fundings SET state = 'posting', approved_by = ${B} WHERE reference = 'TEST-pot-7'`;
      expect((await saga.reconcile()).fundings).toBe(1);
      expect((await tasks.fundings()).find((f) => f.reference === 'TEST-pot-7')?.state).toBe('posted');
      expect((await book.balance(rewardsEngine('USDC'))).amount).toBe(parseAmount('10'));
    });

    it('a sweep the fee account cannot cover is refused once and final', async () => {
      await tasks.requestFunding({ reference: 'TEST-pot-5', sourceModule: 'trade', asset: 'USDC', amount: '5', actor: A });
      const out = await tasks.approveFunding({ reference: 'TEST-pot-5', actor: B });
      expect(out).toMatchObject({ state: 'refused', reason: 'ledger.insufficient_funds', ledgerTxId: null });
      expect(
        await code(tasks.requestFunding({ reference: 'TEST-pot-5', sourceModule: 'trade', asset: 'USDC', amount: '6', actor: A })),
      ).toBe('campaigns.funding_reference_taken');
      expect(await code(tasks.requestFunding({ reference: 'TEST-pot-6', sourceModule: 'trade', asset: 'USDC', amount: 5, actor: A }))).toBe(
        'campaigns.number_on_wire',
      );
    });

    it('refuses a claim the budget has no room for', async () => {
      const c = await joined({ budget: { asset: 'USDC', limit: '10' } });
      await campaigns().join({ campaignId: c.id, accountId: YOU });
      await complete(c.id, ME);
      await complete(c.id, YOU);
      await tasks.claim({ campaignId: c.id, accountId: ME });
      expect(await code(tasks.claim({ campaignId: c.id, accountId: YOU }))).toBe('campaigns.budget_exhausted');
    });

    // Catches: a reward we may still pay (a fee rebate waits as qualified) stops counting, so a campaign promises more than its budget.
    it('every reward holds the budget and the limits, except one that failed, was forfeited, withheld or cancelled', async () => {
      const c = await live();
      const once = { count: 1, periodSeconds: 86_400 };
      const free: Record<string, string[]> = { budget: [], person: [], everyone: [] };
      for (const state of Object.keys(REWARD_STATUS_OF).sort()) {
        const booked = state === 'posted' || state === 'paid' ? 'tx-TEST' : null;
        await db!.sql`DELETE FROM campaigns.reward_intents`;
        await db!.sql`
          INSERT INTO campaigns.reward_intents (reward_key, campaign_id, account_id, period, asset, amount, state, hold_until, form,
            lock_tx_id, locked_at, lock_until, settle, owe_tx_id, owed_at, pay_to_wallet, paid_at, paid_chain_tx, ledger_tx_id)
          VALUES (${rewardKeyOf(c.id, ME, 'once')}, ${c.id}, ${ME}, 'once', 'USDC', '10', ${state}, now(), 'paid',
            'tx-TEST', now(), now(), 'unlock', 'tx-TEST', now(), ${`0x${'a'.repeat(40)}`}, now(), '0xTEST', ${booked})`;
        if ((await drawnOf(db!.sql, c.id)) !== parseAmount('10')) free.budget!.push(state);
        if (!(await limitRefusalOf(db!.sql, c.id, ME, { perCustomer: once, totalRedemptions: null }))) free.person!.push(state);
        if (!(await limitRefusalOf(db!.sql, c.id, YOU, { perCustomer: once, totalRedemptions: 1 }))) free.everyone!.push(state);
      }
      const over = ['cancelled', 'failed', 'forfeited', 'withheld'];
      expect(free).toEqual({ budget: over, person: over, everyone: over });
    });

    const UNLOCK = {
      title: 'TEST sell BTC again',
      event: 'trade.fill' as const,
      market: 'BTC/USDC',
      side: 'sell' as const,
      count: 1,
      streakDays: null,
    };
    const LOCKED: CampaignTasks = { ...STEPS, lock: { kind: 'locked', seconds: 600, step: UNLOCK } };
    const BONUS: CampaignTasks = { ...STEPS, lock: { kind: 'bonus', expirySeconds: 600, appliesTo: ['derivatives'] } };

    it('My Rewards lists only my own rewards in plain status, with totals summed from the rows', async () => {
      expect(await tasks.myRewards({ accountId: ME })).toEqual({ rewards: [], totals: [], more: false });
      const paid = await joined();
      const held = await joined({ tasks: { ...BONUS, holdSeconds: 3600 } });
      const open = await joined({ reward: { asset: 'USDC', amount: '2.5' } });
      const theirs = await joined({}, YOU);
      await earnFees('20');
      await fundPot('TEST-pot-hub', '20');
      await tasks.onFill(fill(ME, { side: 'buy' }));
      await tasks.onFill(fill(ME, { side: 'sell' }));
      await tasks.onFill(fill(YOU, { side: 'buy' }));
      await tasks.onFill(fill(YOU, { side: 'sell' }));
      await tasks.claim({ campaignId: paid.id, accountId: ME });
      await tasks.claim({ campaignId: held.id, accountId: ME });
      wire.mode.frozen = true;
      await tasks.claim({ campaignId: open.id, accountId: ME });
      wire.mode.frozen = false;
      await tasks.claim({ campaignId: theirs.id, accountId: YOU });
      const mine = await tasks.myRewards({ accountId: ME });
      expect(mine.rewards.map((r) => [r.campaignId, r.state, r.status]).sort()).toEqual(
        [
          [paid.id, 'owed', 'owed'],
          [held.id, 'held', 'on_hold'],
          [open.id, 'pending_retry', 'still_open'],
        ].sort(),
      );
      expect(mine.rewards.every((r) => r.campaignName.startsWith('TEST task campaign'))).toBe(true);
      expect(mine.rewards.find((r) => r.status === 'owed')!.owed?.txId).toBeTruthy();
      expect(mine.rewards.find((r) => r.status === 'on_hold')!.holdUntil).toBeTruthy();
      expect(mine.totals.sort((a, b) => a.status.localeCompare(b.status))).toEqual([
        { status: 'on_hold', asset: 'USDC', amount: '10', count: 1 },
        { status: 'owed', asset: 'USDC', amount: '10', count: 1 },
        { status: 'still_open', asset: 'USDC', amount: '2.5', count: 1 },
      ]);
      expect(mine.more).toBe(false);
    });
    const pot = (key: string) => book.balance(campaignLockAccount(key, 'USDC')).then((b) => b.amount);
    const syncLock = async (rewardKey: string, seconds = 600) => {
      await db!.sql`UPDATE campaigns.reward_intents
        SET locked_at = ${new Date(BASE_NOW)}, lock_until = ${new Date(BASE_NOW + seconds * 1000)}
        WHERE reward_key = ${rewardKey}`;
    };
    const later = (seconds: number) => {
      clock = new Date(BASE_NOW + seconds * 1000);
    };

    async function locksReconcile() {
      const rows = await db!.sql<{ reward_key: string; state: string; amount: string; settle: string | null }[]>`
        SELECT reward_key, state, amount::text AS amount, settle FROM campaigns.reward_intents WHERE lock_tx_id IS NOT NULL`;
      for (const r of rows) {
        const open = r.state === 'locked' || r.state === 'settling';
        expect(await pot(r.reward_key)).toBe(open ? parseAmount(r.amount) : 0n);
        expect(await book.getTxByKey(`campaigns:unlock:${r.reward_key}`)).toBeNull();
        expect(Boolean(await book.getTxByKey(`campaigns:forfeit:${r.reward_key}`))).toBe(r.state === 'forfeited');
      }
    }

    it('a locked reward goes into its own pot, and its unlock is refused: the ledger books no customer balance', async () => {
      await earnFees('100');
      await fundPot('TEST-lock-1', '100');
      const c = await joined({ tasks: LOCKED });
      await complete(c.id);
      const { reward } = await tasks.claim({ campaignId: c.id, accountId: ME });
      await syncLock(reward.rewardKey);
      expect(reward).toMatchObject({ state: 'locked', form: 'locked', ledgerTxId: null });
      expect(reward.lock).toMatchObject({ condition: { title: UNLOCK.title, done: 0, target: 1 }, appliesTo: [] });
      expect(await pot(reward.rewardKey)).toBe(parseAmount('10'));
      await tasks.onFill(fill(ME, { side: 'buy' }));
      expect(await tasks.settleLocks()).toBe(0);
      // A sell inside the lock that arrives after it ends still counts, so the reward is never forfeited.
      const sell = fill(ME, { side: 'sell', ts: new Date(BASE_NOW + 590_000).toISOString() });
      later(601);
      await tasks.onFill(sell);
      await tasks.onFill(sell);
      const [a, b] = await Promise.all([tasks.settleLocks(), tasks.settleLocks()]);
      expect(a + b).toBe(1);
      await reconcileLater();
      later(601 + LOCK_FILL_GRACE_SECONDS);
      await tasks.settleLocks();
      const done = (await tasks.progress({ campaignId: c.id, accountId: ME })).reward!;
      expect(done).toMatchObject({ state: 'settling', form: 'locked', reason: 'ledger.custody_layer_off', ledgerTxId: null });
      expect(done.lock?.condition).toMatchObject({ done: 1, target: 1 });
      expect(done.attempts.map((x) => x.outcome)).toEqual(['qualified', 'locked', 'refused']);
      expect(await pot(reward.rewardKey)).toBe(parseAmount('10'));
      await locksReconcile();
    });

    it('a locked reward whose step is not done in time is forfeited once and never given again', async () => {
      await earnFees('100');
      await fundPot('TEST-lock-2', '100');
      const c = await joined({ tasks: LOCKED });
      await complete(c.id);
      const { reward } = await tasks.claim({ campaignId: c.id, accountId: ME });
      await syncLock(reward.rewardKey);
      later(601);
      await tasks.onFill(fill(ME, { side: 'sell', ts: new Date(BASE_NOW + 601_000).toISOString() }));
      expect(await tasks.settleLocks()).toBe(0);
      later(601 + LOCK_FILL_GRACE_SECONDS);
      expect((await Promise.all([tasks.settleLocks(), tasks.settleLocks()])).reduce((x, y) => x + y)).toBe(1);
      expect(await tasks.settleLocks()).toBe(0);
      const again = await tasks.claim({ campaignId: c.id, accountId: ME });
      expect(again.created).toBe(false);
      expect(again.reward).toMatchObject({ state: 'forfeited', reason: 'campaigns.lock_condition_failed' });
      expect(again.reward.ledgerTxId).toBe((await book.getTxByKey(`campaigns:forfeit:${reward.rewardKey}`))!.id);
      expect(await owedTo(ME)).toBe(0n);
      expect((await book.balance(rewardsEngine('USDC'))).amount).toBe(parseAmount('100'));
      await locksReconcile();
    });

    it('a forfeit under the posting freeze stays settling and posts once after it lifts; a lost lock reply posts once', async () => {
      await earnFees('100');
      await fundPot('TEST-lock-3', '100');
      const c = await joined({ tasks: BONUS });
      await complete(c.id);
      wire.mode.next = 'lose-reply';
      const { reward } = await tasks.claim({ campaignId: c.id, accountId: ME });
      expect(reward.state).toBe('unknown');
      await reconcileLater();
      expect((await tasks.progress({ campaignId: c.id, accountId: ME })).reward!.state).toBe('locked');
      later(601);
      wire.mode.frozen = true;
      expect(await tasks.settleLocks()).toBe(1);
      let now = (await tasks.progress({ campaignId: c.id, accountId: ME })).reward!;
      expect(now).toMatchObject({ state: 'settling', reason: 'ledger.frozen' });
      expect(await reconcileLater()).toMatchObject({ intents: 1 });
      wire.mode.frozen = false;
      await reconcileLater();
      await reconcileLater();
      now = (await tasks.progress({ campaignId: c.id, accountId: ME })).reward!;
      expect(now).toMatchObject({ state: 'forfeited', reason: 'campaigns.bonus_expired' });
      await locksReconcile();
    });

    const EARN = {
      name: 'TEST one percent',
      trigger: 'trade.fill.settled',
      minAmount: '10',
      formula: 'amount * 0.01',
    } as const;
    const earning = (over: Partial<CampaignDefinitionInput> = {}) => joined({ tasks: null, earning: [EARN], ...over });

    it('below the condition, in another asset, or by someone who did not join, a fill earns nothing', async () => {
      await earnFees('100');
      await fundPot('TEST-earn-2', '100');
      const c = await earning();
      expect(await tasks.onFill(fill(ME, { quoteAmount: '9.99' }))).toBe(0);
      const BTC_EUR = '0b6f6a8e-4d1c-4f7a-9a31-5c2e7d9b1a03';
      expect(await tasks.onFill(fill(ME, { marketId: BTC_EUR, quoteAmount: '500' }))).toBe(0);
      expect(await tasks.onFill(fill(YOU, { quoteAmount: '500' }))).toBe(0);
      expect(await tasks.onFill(fill(ME, { marketId: ETH_USDC, quoteAmount: '100' }))).toBe(1);
      const [n] = await db!.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM campaigns.reward_intents WHERE campaign_id = ${c.id}`;
      expect(n!.n).toBe(1);
      await reconciles(parseAmount('100'));
    });

    it('never pays past the per person limit or the budget: the last reward is cut to the room left, then none', async () => {
      await earnFees('100');
      await fundPot('TEST-earn-3', '100');
      await earning({ budget: { asset: 'USDC', limit: '12' }, reward: { asset: 'USDC', amount: '10' } });
      people.set(YOU, person(YOU));
      const c2 = (await campaigns().listForOps())[0]!;
      await campaigns().join({ campaignId: c2.id, accountId: YOU });
      for (let i = 0; i < 3; i += 1) await tasks.onFill(fill(ME, { quoteAmount: '600' }));
      expect(await owedTo(ME)).toBe(parseAmount('10'));
      await tasks.onFill(fill(YOU, { quoteAmount: '600' }));
      await tasks.onFill(fill(YOU, { quoteAmount: '600' }));
      expect(await owedTo(YOU)).toBe(parseAmount('2'));
      await reconciles(parseAmount('100'));
    });

    it('reads each name in its own asset: a fee charged in BTC, a quantity in BTC or a deposit in another coin earns nothing in USDC', async () => {
      await earnFees('100');
      await fundPot('TEST-earn-6', '100');
      const c = await earning({
        earning: [
          { name: 'TEST fee', trigger: 'trade.fill.settled', minAmount: null, formula: 'fee * 2' },
          { name: 'TEST qty', trigger: 'trade.fill.settled', minAmount: null, formula: 'qty * 10' },
          { name: 'TEST big deposit', trigger: 'pay.deposit_credit.posted', minAmount: '100', formula: '5' },
        ],
      });
      expect(await tasks.onFill(fill(ME, { quoteAmount: '250', feeAmount: '0.001', feeAsset: 'BTC', qty: '0.01' }))).toBe(0);
      expect(await tasks.onFill(fill(ME, { quoteAmount: '250', feeAmount: '0.25', feeAsset: 'USDC', qty: '0.01' }))).toBe(1);
      const deposit = (eventId: string, asset: string) => ({
        trigger: 'pay.deposit_credit.posted' as const,
        eventId,
        userId: ME,
        at: new Date(BASE_NOW + 1).toISOString(),
        values: { amount: '100' },
        assets: { amount: asset },
      });
      expect(await tasks.onEarningEvent(deposit('dep-doge', 'DOGE'))).toBe(0);
      expect(await tasks.onEarningEvent(deposit('dep-usdt', 'USDC'))).toBe(1);
      const rows = await db!.sql<{ amount: string }[]>`
        SELECT amount::text AS amount FROM campaigns.reward_intents WHERE campaign_id = ${c.id} ORDER BY amount`;
      expect(rows.map((r) => r.amount)).toEqual(['0.500000000000000000', '5.000000000000000000']);
      await reconciles(parseAmount('100'));
    });

    it('a deposit earns by its own id; a lost ledger reply leaves the reward for the reconciler, posted once', async () => {
      await earnFees('100');
      await fundPot('TEST-earn-5', '100');
      await earning({
        earning: [{ name: 'TEST deposit', trigger: 'pay.deposit_credit.posted', minAmount: null, formula: 'min(amount, 3)' }],
      });
      wire.mode.next = 'lose-reply';
      const deposit = {
        trigger: 'pay.deposit_credit.posted' as const,
        eventId: 'dep-1',
        userId: ME,
        at: new Date(BASE_NOW + 1).toISOString(),
        values: { amount: '50' },
        assets: { amount: 'USDC' },
      };
      expect(await tasks.onEarningEvent(deposit)).toBe(1);
      expect(await tasks.onEarningEvent(deposit)).toBe(0);
      await reconcileLater();
      expect(await owedTo(ME)).toBe(parseAmount('3'));
      await reconciles(parseAmount('100'));
    });
  });
}

describe('task rules', () => {
  it('a funds refusal or the freeze after the client retried is unknown: an earlier attempt may still book', () => {
    const retried = (code: string) => {
      const err = new LedgerError('refused', code);
      stampPostAttempts(err, 2);
      return err;
    };
    const once = (code: string) => {
      const err = new LedgerError('refused', code);
      stampPostAttempts(err, 1);
      return err;
    };
    for (const code of ['ledger.insufficient_funds', 'ledger.frozen', 'ledger.invalid_entry'])
      expect(answerOf(retried(code), true)).toEqual({ state: 'unknown', reason: code });
    expect(answerOf(once('ledger.insufficient_funds'), false)).toEqual({ state: 'pending_funding', reason: 'ledger.insufficient_funds' });
    expect(answerOf(once('ledger.frozen'), false)).toEqual({ state: 'pending_retry', reason: 'ledger.frozen' });
    expect(answerOf(once('ledger.invalid_entry'), true)).toEqual({ state: 'failed', reason: 'ledger.invalid_entry' });
  });
});
