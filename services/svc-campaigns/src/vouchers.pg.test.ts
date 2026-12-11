import { campaignsLedgerOver } from './ledger-client.js';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryLedger, houseFees, parseAmount, recipes } from '@intafaced/ledger-client';
import type { CampaignParticipant } from '@intafaced/contracts';
import type { CampaignDefinitionInput } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignService } from './campaigns.js';
import { CampaignsError } from './codes.js';
import { PayoutSaga } from './payouts.js';
import { TaskService } from './tasks.js';
import { VoucherService, type AttemptLimits } from './vouchers.js';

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
  kycTier: 'basic',
  ...over,
});

let clock: Date | null = null;
const now = () => clock ?? new Date();
const later = (ms: number) => new Date(now().getTime() + ms).toISOString();

let names = 0;
const definition = (over: Partial<CampaignDefinitionInput> = {}): CampaignDefinitionInput => ({
  name: `TEST vouchers ${(names += 1)}`,
  type: 'voucher',
  rules: 'TEST voucher rules',
  startsAt: new Date(Date.now() - HOUR).toISOString(),
  endsAt: new Date(Date.now() + 30 * 24 * HOUR).toISOString(),
  participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
  budget: { asset: 'USDT', limit: '100' },
  limits: { perCustomer: { count: 100, periodSeconds: 86_400 }, totalRedemptions: null },
  reward: { asset: 'USDT', amount: '10' },
  vouchers: { claimBy: later(24 * HOUR), useBy: later(48 * HOUR) },
  ...over,
});

const campaigns = () => new CampaignService({ sql: db!.sql, timeZone: () => 'UTC', participants, now });

async function live(over: Partial<CampaignDefinitionInput> = {}) {
  const s = campaigns();
  const c = await s.create({ definition: definition(over), actor: A });
  await s.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
  await s.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
  return s.transition({ id: c.id, action: 'activate', revision: 1, actor: A });
}

async function code(p: Promise<unknown>): Promise<string> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(CampaignsError);
  return (err as CampaignsError).code;
}

let book: MemoryLedger;
let tasks: TaskService;
let vouchers: VoucherService;
let saga: PayoutSaga;
let limits: AttemptLimits | null;
const ADDRESS = '203.0.113.7';

async function fundPot(amount: string) {
  await book.post(
    recipes.deposit({ userId: FUNDER, assetId: 'USDT', amount: parseAmount(amount), rail: 'test', railRef: `fees-${amount}` }),
  );
  await book.post(
    recipes.feeCharge({
      chargeId: `test-${amount}`,
      userId: FUNDER,
      module: 'trade',
      mode: 'asset',
      assetId: 'USDT',
      amount: parseAmount(amount),
    }),
  );
  await tasks.requestFunding({ reference: `vouchers-${amount}`, sourceModule: 'trade', asset: 'USDT', amount, actor: A });
  await tasks.approveFunding({ reference: `vouchers-${amount}`, actor: B });
  expect((await book.balance(houseFees('trade', 'USDT'))).amount).toBe(0n);
}



if (!db) {
} else {
  describe('vouchers (Postgres)', () => {
    beforeEach(async () => {
      await db.sql`TRUNCATE campaigns.redemption_attempts, campaigns.reward_intents, campaigns.vouchers, campaigns.voucher_attempts,
        campaigns.campaign_revisions, campaigns.pot_fundings, campaigns.audit_log, campaigns.campaigns CASCADE`;
      people = new Map([
        [ME, person(ME)],
        [YOU, person(YOU)],
      ]);
      book = new MemoryLedger();
      clock = null;
      saga = new PayoutSaga({ sql: db.sql, ledger: campaignsLedgerOver(book), reconcileAfterSeconds: 1 });
      tasks = new TaskService({
        sql: db.sql,
        participants,
        saga,
        markets: null,
        timeZone: () => 'UTC',
        rollbackWindowSeconds: 86_400,
        now,
      });
      limits = { perAccount: 100, perAddress: 100, windowSeconds: 3600 };
      vouchers = new VoucherService({ sql: db.sql, participants, campaigns: campaigns(), saga, now, attemptLimits: () => limits });
    });











    it('on a campaign with participation rules, a frozen account’s redemption is still withheld, and the rules still refuse one they leave out (#10262)', async () => {
      await fundPot('50');
      const c = await live({ participation: { exclusions: ['business'], regionScope: 'platform', restrictedRegions: null } });
      await campaigns().issueVoucher({ campaignId: c.id, code: 'TEST-FROZEN-RULES', actor: A });
      const v = await vouchers.claim({ code: 'TEST-FROZEN-RULES', accountId: ME, source: ADDRESS });
      people.set(ME, person(ME, { status: 'frozen' }));
      const answer = await vouchers.redeem({ voucherId: v.id, amount: '4', sequence: 1, accountId: ME }).then(
        (held) => ({ refused: null, held }),
        (e: CampaignsError) => ({ refused: e.code, held: null }),
      );
      expect(answer.refused).toBeNull();
      const held = answer.held!;
      expect(held.redemption.reward).toMatchObject({ state: 'withheld', reason: 'account.frozen', ledgerTxId: null });
      expect(held.voucher).toMatchObject({ remaining: '10', state: 'claimed' });
      expect(await book.getTxByKey(`reward:${held.redemption.reward.rewardKey}`)).toBeNull();
      people.set(ME, person(ME, { status: 'frozen', accountType: 'business' }));
      expect(await code(vouchers.redeem({ voucherId: v.id, amount: '1', sequence: 2, accountId: ME }))).toBe('campaigns.not_eligible');
    });


    it('checks and claims count per account and per address; blank limits refuse by name', async () => {
      const c = await live();
      await campaigns().issueVoucher({ campaignId: c.id, code: 'TEST-LIMIT', actor: A });
      limits = { perAccount: 2, perAddress: 3, windowSeconds: 3600 };
      expect(await code(vouchers.validate({ code: 'TEST-NOPE1', accountId: ME, source: ADDRESS }))).toBe('campaigns.voucher_invalid');
      expect(await code(vouchers.claim({ code: 'TEST-NOPE2', accountId: ME, source: ADDRESS }))).toBe('campaigns.voucher_invalid');
      expect(await code(vouchers.claim({ code: 'TEST-LIMIT', accountId: ME, source: '198.51.100.1' }))).toBe(
        'campaigns.attempt_limit_reached',
      );
      expect((await vouchers.validate({ code: 'TEST-LIMIT', accountId: YOU, source: ADDRESS })).claimable).toBe(true);
      expect(await code(vouchers.claim({ code: 'TEST-LIMIT', accountId: YOU, source: ADDRESS }))).toBe('campaigns.attempt_limit_reached');
      clock = new Date(Date.now() + 2 * HOUR);
      expect((await vouchers.claim({ code: 'TEST-LIMIT', accountId: YOU, source: ADDRESS })).state).toBe('claimed');
      expect(await vouchers.pruneAttempts()).toBe(3);
      expect(await vouchers.pruneAttempts()).toBe(0);
      const [{ n }] = (await db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM campaigns.voucher_attempts`) as unknown as [
        { n: number },
      ];
      expect(n).toBe(1);
      limits = null;
      expect(await vouchers.pruneAttempts()).toBe(0);
      expect(await code(vouchers.validate({ code: 'TEST-LIMIT', accountId: ME, source: ADDRESS }))).toBe('campaigns.attempt_limit_unset');
    });
  });
}
