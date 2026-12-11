import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { CampaignParticipant } from '@intafaced/contracts';
import type { CampaignDefinitionInput } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignService } from './campaigns.js';
import { CampaignsError, codeHashOf } from './codes.js';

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
const ME = 'account-me';
const NOW = new Date('2026-10-24T12:00:00.000Z');
let now = NOW;
let zone: string | null = 'UTC';
let people = new Map<string, CampaignParticipant>();
let identityReads = 0;
const participants = {
  read: async (userId: string) => {
    identityReads += 1;
    return people.get(userId) ?? null;
  },
};
const who = (over: Partial<CampaignParticipant> = {}): CampaignParticipant => ({
  userId: '00000000-0000-4000-8000-000000000001',
  accountType: 'individual',
  region: 'DE',
  status: 'active',
  kycTier: 'basic',
  ...over,
});
const service = () =>
  new CampaignService({ sql: db!.sql, timeZone: () => zone, now: () => now, participants, ruleLimits: () => ({ depth: 3, size: 10 }) });


const full = (over: Partial<CampaignDefinitionInput> = {}): CampaignDefinitionInput => ({
  name: 'TEST campaign',
  type: 'task',
  rules: 'TEST rules',
  startsAt: '2026-10-24T11:00:00Z',
  endsAt: '2026-11-24T11:00:00Z',
  participation: { exclusions: [], regionScope: 'platform', restrictedRegions: null },
  budget: { asset: 'USDT', limit: '1000' },
  limits: { perCustomer: { count: 100, periodSeconds: 86_400 }, totalRedemptions: null },
  reward: { asset: 'USDT', amount: '10' },
  ...over,
});

async function live(over: Partial<CampaignDefinitionInput> = {}) {
  const s = service();
  const c = await s.create({ definition: full(over), actor: A });
  await s.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
  await s.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
  return s.transition({ id: c.id, action: 'activate', revision: 1, actor: A });
}

if (!db) {
} else {
  describe('campaigns (Postgres)', () => {
    beforeEach(async () => {
      await db!.truncateAll();
      people = new Map([[ME, who()]]);
      identityReads = 0;
      now = NOW;
      zone = 'UTC';
    });






    it('review requests sent at once for one account make one review, and none of them raises (#6337, #6398)', async () => {
      const s = service();
      const c = await live({
        name: 'TEST no business, many at once',
        participation: { exclusions: ['business'], regionScope: 'platform', restrictedRegions: null },
      });
      for (let round = 0; round < 5; round += 1) {
        const accountId = `account-firm-race-${round}`;
        people.set(accountId, who({ accountType: 'business' }));
        const answers = await Promise.all(Array.from({ length: 8 }, () => s.requestReview({ campaignId: c.id, accountId })));
        expect(answers.filter((a) => a.created)).toHaveLength(1);
        for (const a of answers) expect(a.review).toEqual(answers[0]!.review);
      }
      const [count] = await db!.sql<
        { n: number }[]
      >`SELECT count(*)::int AS n FROM campaigns.eligibility_reviews WHERE campaign_id = ${c.id}`;
      expect(count?.n).toBe(5);
    });












    /** Waits until `n` other sessions are blocked on a lock, so a race is set up on purpose, not by timing. */
    async function blocked(n: number, locktype: 'advisory' | 'transactionid') {
      for (let i = 0; i < 400; i++) {
        const [w] = await db!.sql<{ n: number }[]>`
          SELECT (SELECT count(*)::int FROM pg_locks WHERE NOT granted AND locktype = ${locktype}) AS n, pg_sleep(0.025)`;
        if (w!.n >= n) return;
      }
      throw new Error(`fewer than ${n} sessions blocked on a ${locktype} lock`);
    }

    it('the same voucher issued three times at once is one voucher, returned to every call (#8904)', async () => {
      const c = await live({ type: 'voucher', reward: { asset: 'USDT', amount: '5' } });
      const held = await db!.sql.reserve();
      let out: Awaited<ReturnType<CampaignService['issueVoucher']>>[];
      try {
        await held`BEGIN`;
        await held`SELECT pg_advisory_xact_lock(hashtext(${`voucher:code:${codeHashOf('TEST-RACE')}`}))`;
        const issuing = Promise.all([A, B, A].map((actor) => service().issueVoucher({ campaignId: c.id, code: 'TEST-RACE', actor })));
        await blocked(3, 'advisory');
        await held`COMMIT`;
        out = await issuing;
      } finally {
        held.release();
      }
      expect(new Set(out.map((v) => v.id)).size).toBe(1);
      for (const v of out) expect(v).toEqual(out[0]);
      expect(out[0]).toMatchObject({ code: 'TEST-RACE', revision: 1, face: { asset: 'USDT', amount: '5' } });
      const rows = await db!.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM campaigns.vouchers WHERE campaign_id = ${c.id}`;
      expect(rows[0]!.n).toBe(1);
      const audits = await db!.sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM campaigns.audit_log WHERE action = 'campaign.voucher.issue' AND target = ${c.id}`;
      expect(audits[0]!.n).toBe(1);
    });

    it('an issue that meets a batch row of the same code still being written refuses voucher_code_taken, never 23505 (#8904)', async () => {
      const c = await live({ type: 'voucher', reward: { asset: 'USDT', amount: '5' } });
      const held = await db!.sql.reserve();
      let err: unknown;
      try {
        await held`BEGIN`;
        await held`
          INSERT INTO campaigns.code_batches (id, campaign_id, reference, source, count, created_by)
          VALUES ('cbt_race', ${c.id}, 'TEST race', 'imported', 1, ${A})`;
        await held`
          INSERT INTO campaigns.vouchers (id, campaign_id, code, code_hash, code_last4, issue_key, revision, face_asset, face_amount,
            issued_by, state, batch_id)
          VALUES ('vch_batch_race', ${c.id}, NULL, ${codeHashOf('TEST-BATCH')}, 'ATCH', 'voucher:batch:cbt_race:1', 1, 'USDT', '5',
            ${A}, 'generated', 'cbt_race')`;
        const issuing = service()
          .issueVoucher({ campaignId: c.id, code: 'TEST-BATCH', actor: A })
          .then(
            () => null,
            (e: unknown) => e,
          );
        await blocked(1, 'transactionid');
        await held`COMMIT`;
        err = await issuing;
      } finally {
        held.release();
      }
      expect(err).toBeInstanceOf(CampaignsError);
      expect((err as CampaignsError).code).toBe('campaigns.voucher_code_taken');
      const rows = await db!.sql<{ id: string }[]>`SELECT id FROM campaigns.vouchers WHERE campaign_id = ${c.id}`;
      expect(rows.map((r) => r.id)).toEqual(['vch_batch_race']);
    });













  });
}


