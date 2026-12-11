import { campaignsLedgerOver } from './ledger-client.js';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { LedgerError, MemoryLedger, campaignLockAccount, parseAmount, recipes, stampPostAttempts, rewardsEngine, userAvailable, type MemoryLedgerBook, type PostRequest } from '@intafaced/ledger-client';
import type { CampaignParticipant } from '@intafaced/contracts';
import type { CampaignDefinitionInput, CampaignTasks } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignService } from './campaigns.js';
import { CampaignsError } from './codes.js';
import { PayoutSaga, answerOf } from './payouts.js';
import { type MarketNames } from './markets.js';
import { ageReward } from './test-age-door.js';
import { TaskService, LOCK_FILL_GRACE_SECONDS, earningPeriodOf, type FillEvent } from './tasks.js';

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
const FUNDER = '00000000-0000-4000-8000-0000000000c3';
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
    { title: 'TEST buy BTC', event: 'trade.fill', market: 'BTC/USDT', side: 'buy', count: 1, streakDays: null },
    { title: 'TEST sell BTC', event: 'trade.fill', market: 'BTC/USDT', side: 'sell', count: 1, streakDays: null },
    { title: 'TEST trade twice', event: 'trade.fill', market: null, side: null, count: 2, streakDays: null },
  ],
  claimWindowSeconds: 3600,
  holdSeconds: 0,
  lock: null,
  kycGate: 'full',
};

let names = 0;
const definition = (over: Partial<CampaignDefinitionInput> = {}): CampaignDefinitionInput => ({
  name: `TEST task campaign ${(names += 1)}`,
  type: 'task',
  rules: 'TEST rules',
  startsAt: new Date(Date.now() - HOUR).toISOString(),
  endsAt: new Date(Date.now() + 30 * 24 * HOUR).toISOString(),
  participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
  budget: { asset: 'USDT', limit: '100' },
  limits: { perCustomer: { count: 100, periodSeconds: 86_400 }, totalRedemptions: null },
  reward: { asset: 'USDT', amount: '10' },
  tasks: STEPS,
  ...over,
});

const campaigns = () => new CampaignService({ sql: db!.sql, timeZone: () => 'UTC', participants });

async function live(over: Partial<CampaignDefinitionInput> = {}) {
  const s = campaigns();
  const c = await s.create({ definition: definition(over), actor: A });
  await s.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
  await s.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
  return s.transition({ id: c.id, action: 'activate', revision: 1, actor: A });
}

const BTC_USDT = '0b6f6a8e-4d1c-4f7a-9a31-5c2e7d9b1a01';
const ETH_USDT = '0b6f6a8e-4d1c-4f7a-9a31-5c2e7d9b1a02';
const LISTED: MarketNames = {
  symbolOf: async (id) => ({ [BTC_USDT]: 'BTC/USDT', [ETH_USDT]: 'ETH/USDT' })[id] ?? null,
};

let fills = 0;
// External: A fill counts from its join on (`created_at <= ts`). Postgres stamps the join to the microsecond and a JavaScript time
// has whole milliseconds, so a fill made in the join's own millisecond read as before it, and a step was not counted
// (`expected 1 to be 3` in complete(), most runs on a fast machine). A fill made now is a millisecond after.
const fill = (userId: string, over: Partial<FillEvent> = {}): FillEvent => ({
  fillId: `fill-${(fills += 1)}`,
  userId,
  marketId: BTC_USDT,
  side: 'buy',
  ts: new Date(Date.now() + 1).toISOString(),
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

async function earnFees(amount: string) {
  await book.post(
    recipes.deposit({ userId: FUNDER, assetId: 'USDT', amount: parseAmount(amount), rail: 'test', railRef: `fees-${amount}-${fills}` }),
  );
  await book.post(
    recipes.feeCharge({
      chargeId: `test-${amount}-${fills}`,
      userId: FUNDER,
      module: 'trade',
      mode: 'asset',
      assetId: 'USDT',
      amount: parseAmount(amount),
    }),
  );
}

async function fundPot(reference: string, amount: string) {
  await tasks.requestFunding({ reference, sourceModule: 'trade', asset: 'USDT', amount, actor: A });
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

const free = async (userId: string) => (await book.balance(userAvailable(userId, 'USDT'))).amount;

async function reconciles(potFunded: bigint) {
  const paid = await db!.sql<{ account_id: string; amount: string; reward_key: string }[]>`
    SELECT account_id, amount::text AS amount, reward_key FROM campaigns.reward_intents WHERE state = 'posted'`;
  let total = 0n;
  for (const p of paid) {
    total += parseAmount(p.amount);
    expect(await book.getTxByKey(`reward:${p.reward_key}`)).not.toBeNull();
  }
  const got = (await free(ME)) + (await free(YOU));
  expect(got).toBe(total);
  expect((await book.balance(rewardsEngine('USDT'))).amount).toBe(potFunded - total);
}

if (!db) {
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
      saga = new PayoutSaga({ sql: db.sql, ledger: campaignsLedgerOver(wire.ledger), reconcileAfterSeconds: 1 });
      tasks = new TaskService({
        sql: db.sql,
        participants,
        saga,
        markets: LISTED,
        timeZone: () => 'UTC',
        rollbackWindowSeconds: 86_400,
        now: () => clock ?? new Date(),
      });
    });

    async function joined(over: Partial<CampaignDefinitionInput> = {}, who = ME) {
      const c = await live(over);
      await campaigns().join({ campaignId: c.id, accountId: who });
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

























    it('a sweep refused for funds only after the client retried stays open, and the reconciler posts the same key', async () => {
      await earnFees('5');
      await tasks.requestFunding({ reference: 'TEST-pot-r', sourceModule: 'trade', asset: 'USDT', amount: '5', actor: A });
      wire.mode.next = 'short-after-retry';
      const out = await tasks.approveFunding({ reference: 'TEST-pot-r', actor: B });
      expect(out).toMatchObject({ state: 'unknown', reason: 'ledger.insufficient_funds', ledgerTxId: null });
      await reconcileLater();
      const [row] = await db!.sql<{ state: string }[]>`SELECT state FROM campaigns.pot_fundings WHERE reference = 'TEST-pot-r'`;
      expect(row?.state).toBe('posted');
    });



    const UNLOCK = {
      title: 'TEST sell BTC again',
      event: 'trade.fill' as const,
      market: 'BTC/USDT',
      side: 'sell' as const,
      count: 1,
      streakDays: null,
    };
    const LOCKED: CampaignTasks = { ...STEPS, lock: { kind: 'locked', seconds: 600, step: UNLOCK } };
    const BONUS: CampaignTasks = { ...STEPS, lock: { kind: 'bonus', expirySeconds: 600, appliesTo: ['derivatives'] } };
    const pot = (key: string) => book.balance(campaignLockAccount(key, 'USDT')).then((b) => b.amount);
    const later = (seconds: number) => {
      clock = new Date(Date.now() + seconds * 1000);
    };

    async function locksReconcile() {
      const rows = await db!.sql<{ reward_key: string; state: string; amount: string; settle: string | null }[]>`
        SELECT reward_key, state, amount::text AS amount, settle FROM campaigns.reward_intents WHERE lock_tx_id IS NOT NULL`;
      for (const r of rows) {
        const open = r.state === 'locked' || r.state === 'settling';
        expect(await pot(r.reward_key)).toBe(open ? parseAmount(r.amount) : 0n);
        expect(await book.getTxByKey(`reward:${r.reward_key}`)).toBeNull();
        expect(Boolean(await book.getTxByKey(`campaigns:unlock:${r.reward_key}`))).toBe(r.state === 'posted');
        expect(Boolean(await book.getTxByKey(`campaigns:forfeit:${r.reward_key}`))).toBe(r.state === 'forfeited');
      }
    }







    const EARN = {
      name: 'TEST one percent',
      trigger: 'trade.fill.settled',
      minAmount: '10',
      formula: 'amount * 0.01',
    } as const;
    const earning = (over: Partial<CampaignDefinitionInput> = {}) => joined({ tasks: null, earning: [EARN], ...over });






    it('a points rule gives nothing and stores nothing while the owner question is open; the rule beside it still pays (J-campaigns-15 #5)', async () => {
      await earnFees('100');
      await fundPot('TEST-earn-points', '100');
      const c = await earning({
        earning: [
          { name: 'TEST deposit points', trigger: 'pay.deposit_credit.posted', minAmount: null, formula: '50', effect: 'points' },
          { name: 'TEST deposit', trigger: 'pay.deposit_credit.posted', minAmount: null, formula: '2' },
        ],
      });
      const stored = await campaigns().getForOps({ id: c.id });
      expect(stored.earning.map((r) => r.effect ?? 'incentive')).toEqual(['points', 'incentive']);
      const deposit = {
        trigger: 'pay.deposit_credit.posted' as const,
        eventId: 'dep-points-1',
        userId: ME,
        at: new Date().toISOString(),
        values: { amount: '10' },
        assets: { amount: 'USDT' },
      };
      expect(await tasks.onEarningEvent(deposit)).toBe(1);
      const rows = await db!.sql<{ amount: string; period: string }[]>`
        SELECT amount::text AS amount, period FROM campaigns.reward_intents WHERE campaign_id = ${c.id}`;
      expect(rows).toEqual([{ amount: '2.000000000000000000', period: earningPeriodOf('TEST deposit', 'dep-points-1') }]);
      await reconciles(parseAmount('100'));
    });


    it('the TEST age door: an aged hold is released by the next pass at the real time, and paid once', async () => {
      const c = await joined({ tasks: { ...STEPS, holdSeconds: 600 } });
      await earnFees('10');
      await fundPot('TEST-pot-age-1', '10');
      await complete(c.id);
      const claimed = await tasks.claim({ campaignId: c.id, accountId: ME });
      const before = (await tasks.progress({ campaignId: c.id, accountId: ME })).reward!;
      expect(await tasks.releaseHolds()).toBe(0);
      const aged = await ageReward(db!.sql)(claimed.reward.rewardKey, 601_000);
      expect(aged).toMatchObject({ state: 'held', lockedAt: null, lockUntil: null });
      const after = (await tasks.progress({ campaignId: c.id, accountId: ME })).reward!;
      expect(Date.parse(after.holdUntil!)).toBe(Date.parse(before.holdUntil!) - 601_000);
      expect(Date.parse(after.createdAt)).toBe(Date.parse(before.createdAt) - 601_000);
      expect(aged!.holdUntil).toBe(after.holdUntil);
      expect(Date.parse(after.holdUntil!)).toBeLessThan(Date.now());
      expect(clock).toBeNull();
      expect((await Promise.all([tasks.releaseHolds(), tasks.releaseHolds()])).reduce((a, b) => a + b, 0)).toBe(1);
      await reconcileLater();
      const p = await tasks.progress({ campaignId: c.id, accountId: ME });
      expect(p.reward!.attempts.map((a) => a.outcome)).toEqual(['held', 'released', 'posted']);
      expect(await free(ME)).toBe(parseAmount('10'));
      await reconciles(parseAmount('10'));
    });

    it('the TEST age door: an aged lock past its grace forfeits on the next pass, not inside the grace', async () => {
      await earnFees('100');
      await fundPot('TEST-lock-age', '100');
      const locked = await joined({ tasks: LOCKED });
      await complete(locked.id);
      const { reward } = await tasks.claim({ campaignId: locked.id, accountId: ME });
      await ageReward(db!.sql)(reward.rewardKey, 601_000);
      expect(await tasks.settleLocks()).toBe(0);
      const aged = await ageReward(db!.sql)(reward.rewardKey, LOCK_FILL_GRACE_SECONDS * 1000);
      expect(Date.parse(aged!.lockUntil!) - Date.parse(aged!.lockedAt!)).toBe(600_000);
      expect(await tasks.settleLocks()).toBe(1);
      expect((await tasks.claim({ campaignId: locked.id, accountId: ME })).reward).toMatchObject({
        state: 'forfeited',
        reason: 'campaigns.lock_condition_failed',
      });
      expect(clock).toBeNull();
      await locksReconcile();
    });

    it('the TEST age door: a lock already decided and still settling is not aged', async () => {
      await earnFees('100');
      await fundPot('TEST-lock-age-settling', '100');
      const c = await joined({ tasks: LOCKED });
      await complete(c.id);
      const { reward } = await tasks.claim({ campaignId: c.id, accountId: ME });
      await ageReward(db!.sql)(reward.rewardKey, 601_000 + LOCK_FILL_GRACE_SECONDS * 1000);
      wire.mode.frozen = true;
      expect(await tasks.settleLocks()).toBe(1);
      const settling = (await tasks.progress({ campaignId: c.id, accountId: ME })).reward!;
      expect(settling.state).toBe('settling');
      expect(await ageReward(db!.sql)(reward.rewardKey, 60_000)).toBeNull();
      expect((await tasks.progress({ campaignId: c.id, accountId: ME })).reward).toEqual(settling);
      wire.mode.frozen = false;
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
