import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createTestDatabase, postgresAvailable, type TestDatabase } from '@intafaced/db/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { CampaignParticipant } from '@intafaced/contracts';
import type { CampaignDefinitionInput } from '@intafaced/contracts/campaigns-catalogue';
import { CampaignService, reviewKeyOf } from './campaigns.js';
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

async function code(p: Promise<unknown>): Promise<string> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(CampaignsError);
  return (err as CampaignsError).code;
}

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
  describe.skip('campaigns (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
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

    it('an excluded account kind reads not_eligible, cannot join, and may ask for one review', async () => {
      const s = service();
      const c = await live({
        name: 'TEST no business',
        participation: { exclusions: ['business'], regionScope: 'platform', restrictedRegions: null },
      });
      people.set('account-firm', who({ accountType: 'business' }));
      const page = await s.get({ id: c.id, accountId: 'account-firm' });
      expect(page.eligibility).toEqual({ state: 'not_eligible', review: null });
      expect(await code(s.join({ campaignId: c.id, accountId: 'account-firm' }))).toBe('campaigns.not_eligible');
      const [one, two] = await Promise.all([
        s.requestReview({ campaignId: c.id, accountId: 'account-firm' }),
        s.requestReview({ campaignId: c.id, accountId: 'account-firm' }),
      ]);
      expect([one.created, two.created].sort()).toEqual([false, true]);
      expect(two.review).toEqual(one.review);
      const [count] = await db!.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM campaigns.eligibility_reviews`;
      expect(count?.n).toBe(1);
      const [row] = await db!.sql<{ review_key: string; reason: string }[]>`SELECT review_key, reason FROM campaigns.eligibility_reviews`;
      expect(row).toEqual({ review_key: reviewKeyOf(c.id, 'account-firm'), reason: 'not_eligible' });
      expect((await s.get({ id: c.id, accountId: 'account-firm' })).eligibility?.review).toEqual({ requestedAt: one.review.requestedAt });
      expect((await s.get({ id: c.id, accountId: ME })).eligibility).toEqual({ state: 'eligible', review: null });
      expect(await code(s.requestReview({ campaignId: c.id, accountId: ME }))).toBe('campaigns.review_not_needed');
      expect((await s.join({ campaignId: c.id, accountId: ME })).created).toBe(true);
      identityReads = 0;
      expect((await s.get({ id: c.id, accountId: ME })).eligibility).toBeNull();
      expect((await s.join({ campaignId: c.id, accountId: ME })).created).toBe(false);
      expect(identityReads).toBe(0);
      await s.transition({ id: c.id, action: 'end', revision: 1, actor: A });
      people.set('account-firm-2', who({ accountType: 'business' }));
      expect((await s.get({ id: c.id, accountId: 'account-firm-2' })).eligibility).toBeNull();
      expect(await code(s.requestReview({ campaignId: c.id, accountId: 'account-firm-2' }))).toBe('campaign.not_active');
      expect(identityReads).toBe(0);
      const noInst = await live({
        name: 'TEST no institutions',
        participation: { exclusions: ['institution'], regionScope: 'platform', restrictedRegions: null },
      });
      people.set('account-inst', who({ kycTier: 'institutional' }));
      people.set('account-frozen', who({ status: 'frozen' }));
      expect(await code(s.join({ campaignId: noInst.id, accountId: 'account-inst' }))).toBe('campaigns.not_eligible');
      expect(await code(s.join({ campaignId: noInst.id, accountId: 'account-frozen' }))).toBe('campaigns.not_eligible');
    });

    it('a restricted region, or no region recorded, reads region_blocked with one answer for everyone', async () => {
      const s = service();
      const c = await live({ name: 'TEST region', participation: { exclusions: [], regionScope: 'listed', restrictedRegions: ['FR'] } });
      people.set('account-fr1', who({ region: 'FR' }));
      people.set('account-fr2', who({ region: 'FR' }));
      people.set('account-none', who({ region: null }));
      for (const id of ['account-fr1', 'account-fr2', 'account-none']) {
        expect((await s.get({ id: c.id, accountId: id })).eligibility?.state).toBe('region_blocked');
        expect(await code(s.join({ campaignId: c.id, accountId: id }))).toBe('campaigns.region_blocked');
      }
      expect((await s.requestReview({ campaignId: c.id, accountId: 'account-fr1' })).created).toBe(true);
      expect((await s.join({ campaignId: c.id, accountId: ME })).created).toBe(true);
    });

    it('identity not answering is unread, never eligible; a campaign open to everyone never asks it', async () => {
      const s = service();
      const ruled = await live({
        name: 'TEST ruled',
        participation: { exclusions: ['business'], regionScope: 'platform', restrictedRegions: null },
      });
      expect((await s.get({ id: ruled.id, accountId: 'account-unknown' })).eligibility?.state).toBe('unread');
      expect(await code(s.join({ campaignId: ruled.id, accountId: 'account-unknown' }))).toBe('campaigns.participant_unread');
      expect(await code(s.requestReview({ campaignId: ruled.id, accountId: 'account-unknown' }))).toBe('campaigns.participant_unread');
      const [count] = await db!.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM campaigns.participations`;
      expect(count?.n).toBe(0);
      const open = await live({ name: 'TEST open' });
      identityReads = 0;
      expect((await s.get({ id: open.id, accountId: 'account-unknown' })).eligibility).toEqual({ state: 'eligible', review: null });
      expect((await s.join({ campaignId: open.id, accountId: 'account-unknown' })).created).toBe(true);
      expect(identityReads).toBe(0);
    });

    it('one person asks, a different person approves; activation needs the approval', async () => {
      const s = service();
      const c = await s.create({ definition: full(), actor: A });
      expect(await code(s.transition({ id: c.id, action: 'activate', revision: 1, actor: A }))).toBe('campaigns.approval_required');
      expect(await code(s.transition({ id: c.id, action: 'approve', revision: 1, actor: B }))).toBe('campaign.invalid_transition');
      await s.transition({ id: c.id, action: 'submit', revision: 1, actor: A });
      expect(await code(s.transition({ id: c.id, action: 'activate', revision: 1, actor: B }))).toBe('campaigns.approval_required');
      expect(await code(s.transition({ id: c.id, action: 'approve', revision: 1, actor: A }))).toBe('campaigns.second_person_required');
      await expect(db!.sql`UPDATE campaigns.campaigns SET approved_by = submitted_by WHERE id = ${c.id}`).rejects.toThrow(
        /campaigns_second_person_ck/,
      );
      const approved = await s.transition({ id: c.id, action: 'approve', revision: 1, actor: B });
      expect(approved).toMatchObject({ state: 'approved', submittedBy: A, approvedBy: B });
      expect((await s.transition({ id: c.id, action: 'approve', revision: 1, actor: B })).state).toBe('approved');
      expect(await code(s.transition({ id: c.id, action: 'approve', revision: 2, actor: B }))).toBe('campaign.revision_conflict');
      expect(await code(s.transition({ id: c.id, action: 'approve', revision: 1, actor: A }))).toBe('campaigns.second_person_required');
      expect((await s.transition({ id: c.id, action: 'activate', revision: 1, actor: A })).state).toBe('active');
      expect((await s.update({ id: c.id, revision: 1, definition: full({ rules: 'changed' }), actor: A })).pendingChange?.revision).toBe(2);
    });

    it('whoever wrote the draft cannot approve it, even when someone else asked', async () => {
      const s = service();
      const c = await s.create({ definition: full(), actor: A });
      await s.transition({ id: c.id, action: 'submit', revision: 1, actor: B });
      expect(await code(s.transition({ id: c.id, action: 'approve', revision: 1, actor: A }))).toBe('campaigns.second_person_required');
      await expect(
        db!.sql`UPDATE campaigns.campaigns SET approved_by = created_by, approved_revision = 1 WHERE id = ${c.id}`,
      ).rejects.toThrow(/campaigns_second_person_ck/);
      expect((await s.transition({ id: c.id, action: 'approve', revision: 1, actor: 'operator-c' })).approvedBy).toBe('operator-c');
    });

    it('an edit of a live campaign is revision n+1 beside it; a second person puts it live; joins keep their revision', async () => {
      const s = service();
      const c = await live();
      expect((await s.join({ campaignId: c.id, accountId: ME })).participation.revision).toBe(1);
      expect(await code(s.update({ id: c.id, revision: 2, definition: full({ rules: 'TEST v2' }), actor: A }))).toBe(
        'campaign.revision_conflict',
      );
      expect(await code(s.update({ id: c.id, revision: 1, definition: full({ type: 'voucher' }), actor: A }))).toBe('campaign.type_locked');
      const changed = await s.update({
        id: c.id,
        revision: 1,
        definition: full({ rules: 'TEST v2', reward: { asset: 'USDT', amount: '12' } }),
        actor: A,
      });
      expect(changed).toMatchObject({
        revision: 1,
        rules: 'TEST rules',
        state: 'active',
        pendingChange: { revision: 2, state: 'draft', createdBy: A },
      });
      expect(changed.pendingChange?.definition).toMatchObject({ rules: 'TEST v2', reward: { asset: 'USDT', amount: '12' } });
      const again = await s.update({
        id: c.id,
        revision: 2,
        definition: full({ rules: 'TEST v3', reward: { asset: 'USDT', amount: '12' } }),
        actor: A,
      });
      expect(again.pendingChange).toMatchObject({ revision: 3, state: 'draft' });
      await s.update({ id: c.id, revision: 3, definition: full({ rules: 'TEST v4', budget: null }), actor: A });
      expect((await s.validate({ id: c.id })).missing.map((m) => m.code)).toEqual(['campaigns.budget_unset']);
      expect(await code(s.transition({ id: c.id, action: 'submit', revision: 4, actor: A }))).toBe('campaigns.budget_unset');
      await s.update({ id: c.id, revision: 4, definition: full({ rules: 'TEST v5', reward: { asset: 'USDT', amount: '12' } }), actor: A });
      expect(await code(s.transition({ id: c.id, action: 'approve', revision: 5, actor: B }))).toBe('campaign.invalid_transition');
      expect((await s.transition({ id: c.id, action: 'submit', revision: 5, actor: A })).pendingChange?.state).toBe('pending_approval');
      expect(await code(s.transition({ id: c.id, action: 'pause', revision: 5, actor: A }))).toBe('campaign.invalid_transition');
      expect(await code(s.transition({ id: c.id, action: 'approve', revision: 5, actor: A }))).toBe('campaigns.second_person_required');
      const out = await s.transition({ id: c.id, action: 'approve', revision: 5, actor: B });
      expect(out).toMatchObject({
        revision: 5,
        rules: 'TEST v5',
        reward: { amount: '12' },
        state: 'active',
        approvedBy: B,
        pendingChange: null,
      });
      expect((await s.transition({ id: c.id, action: 'approve', revision: 5, actor: B })).revision).toBe(5);
      expect((await s.join({ campaignId: c.id, accountId: ME })).participation.revision).toBe(1);
      people.set('account-new', who());
      expect((await s.join({ campaignId: c.id, accountId: 'account-new' })).participation.revision).toBe(5);
      const history = await db!.sql<{ revision: number; approved_by: string }[]>`
        SELECT revision, approved_by FROM campaigns.campaign_revisions WHERE campaign_id = ${c.id} ORDER BY revision`;
      expect(history.map((h) => [h.revision, h.approved_by])).toEqual([
        [1, B],
        [5, B],
      ]);
      expect(await code(s.transition({ id: c.id, action: 'archive', revision: 5, actor: A }))).toBe('campaign.archive_active');
    });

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
