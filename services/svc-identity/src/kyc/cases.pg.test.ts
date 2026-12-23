import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { kycHistoryOutputSchema } from '@intafaced/contracts/identity-kyc-cases';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { AuthService } from '../auth/auth-service.js';
import { parseKycRejectReasons, relayKycCaseEvents } from './cases.js';

function identityTestUrl(): string {
  const raw = process.env.TEST_DATABASE_URL ?? 'postgres://test:test@127.0.0.1:55432/intafaced_test';
  const parsed = new URL(raw);
  if (!parsed.pathname.endsWith('_test')) parsed.pathname = '/intafaced_test';
  return parsed.toString();
}

const DATABASE_URL = identityTestUrl();
const tokenConfig = {
  secret: 'an-identity-kyc-cases-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };
const here = dirname(fileURLToPath(import.meta.url));
const drizzleDir = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

const REASONS = parseKycRejectReasons(
  JSON.stringify([
    { code: 'document_unreadable', reason: 'TEST: the photo of your ID could not be read.', guidance: 'TEST: upload a sharp photo.' },
    { code: 'name_mismatch', reason: 'TEST: the name does not match.', guidance: 'TEST: use the name on your ID.' },
  ]),
);

const available = await postgresAvailable(DATABASE_URL);

if (!available) {
  describe.skip('KYC cases (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: DATABASE_URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  afterAll(async () => {
    await db.drop();
  });
  const bus = new MemoryEventBus('svc-identity');
  const auth = new AuthService(
    db.sql,
    bus,
    new RankService(db.sql, bus),
    tokenConfig,
    webauthnConfig,
    randomBytes(32).toString('base64'),
    undefined,
    undefined,
    25,
  );
  auth.useLogger({ warn: () => undefined });
  const relay = (b: Parameters<typeof relayKycCaseEvents>[0]['bus'] = bus) =>
    relayKycCaseEvents({ sql: db.sql, bus: b, now: () => new Date('2026-06-01T00:00:00.000Z') });

  let n = 0;
  async function person() {
    const handle = `kc${process.pid}x${++n}`;
    const session = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
    return session.userId;
  }
  const reject = (recordId: string, reviewerId: string, reasonCode = 'document_unreadable', extra = {}) =>
    auth.rejectKycRecord({ recordId, reviewerId, reasonCode, approvalParties: [], ...extra });
  const history = async (userId: string) => kycHistoryOutputSchema.parse({ cases: await auth.listKycCases(userId, 50, REASONS) }).cases;
  const counts = async (userId: string) => {
    const [row] = await db.sql<Array<{ cases: number; events: number }>>`
      SELECT (SELECT count(*)::int FROM kyc_cases WHERE user_id = ${userId}) AS cases,
             (SELECT count(*)::int FROM kyc_case_events e JOIN kyc_cases c ON c.id = e.case_id WHERE c.user_id = ${userId}) AS events`;
    return row!;
  };

  beforeEach(async () => {
    await db.sql`UPDATE kyc_case_events SET published_at = now() WHERE published_at IS NULL`;
    bus.reset();
  });

  // Catches: a document, a file, a phone number or a json blob kept beside the KYC decision, by a new, renamed or retyped column or the table made again; types and lint don't read SQL.
  it('after every migration, kyc_records holds the decision and a pointer to the provider, and nothing about the person', async () => {
    const columns = await db.sql<Array<{ name: string; type: string }>>`
      SELECT attname AS name, format_type(atttypid, NULL) AS type FROM pg_attribute
      WHERE attrelid = 'kyc_records'::regclass AND attnum > 0 AND NOT attisdropped`;
    expect(Object.fromEntries(columns.map(({ name, type }) => [name, type]))).toEqual({
      id: 'uuid',
      user_id: 'uuid',
      tier: 'kyc_tier',
      provider_ref: 'text',
      jurisdiction: 'text',
      status: 'kyc_status',
      reviewed_at: 'timestamp with time zone',
      expires_at: 'timestamp with time zone',
      created_at: 'timestamp with time zone',
      reviewed_by: 'text',
    });
  });

  describe('KYC cases', () => {
    it('a submission opens one case with one history row, published once as kycSubmitted', async () => {
      const userId = await person();
      const record = await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      expect(await counts(userId)).toEqual({ cases: 1, events: 1 });
      const [open] = await history(userId);
      expect(open).toMatchObject({
        recordId: record.id,
        tier: 'basic',
        jurisdiction: 'DE',
        state: 'submitted',
        version: 1,
        followsCaseId: null,
      });
      expect(open!.reason).toBeNull();
      expect(open!.history).toEqual([{ version: 1, state: 'submitted', at: record.createdAt.toISOString() }]);

      expect(await relay()).toBe(1);
      const sent = bus.emitted('kycSubmitted');
      expect(sent.map((e) => e.payload)).toEqual([
        { userId, caseId: open!.id, version: 1, previousCaseId: null, submittedAt: record.createdAt.toISOString() },
      ]);
      expect(sent[0]!.idempotencyKey).toBe(`identity.kyc.submitted:${open!.id}:1`);
      expect(await relay()).toBe(0);
    });

    // Catches: a person sending verification requests again right after the last allowed rejection, or one person's rejections locking another; the router tests only mock this refusal.
    it('after the allowed rejections a new request waits for the lockout, for that person only', async () => {
      const [userId, other, operator] = [await person(), await person(), await person()];
      const send = (who: string) => auth.submitKyc({ userId: who, tier: 'basic', jurisdiction: 'DE' });
      auth.useKycAttemptLimit({ maxDenials: 2, windowHours: 24, lockoutHours: 48 });
      try {
        await reject((await send(userId)).id, operator);
        await reject((await send(userId)).id, operator);
        await expect(send(userId)).rejects.toMatchObject({ code: 'kyc.attempts_exhausted' });
        expect(await counts(userId)).toEqual({ cases: 2, events: 4 });
        await expect(send(other)).resolves.toMatchObject({ status: 'pending' });
        await db.sql`ALTER TABLE kyc_case_events DISABLE TRIGGER USER`;
        await db.sql`
          UPDATE kyc_case_events SET at = at - interval '49 hours' WHERE case_id IN (SELECT id FROM kyc_cases WHERE user_id = ${userId})`;
        await expect(send(userId)).resolves.toMatchObject({ status: 'pending' });
      } finally {
        await db.sql`ALTER TABLE kyc_case_events ENABLE TRIGGER USER`;
        auth.useKycAttemptLimit(null);
      }
    });

    it('a reject with a listed code moves the record and the case together, with one history row and one event', async () => {
      const userId = await person();
      const operator = await person();
      const record = await auth.submitKyc({ userId, tier: 'full', jurisdiction: 'DE' });
      await relay();
      bus.reset();
      const rejected = await reject(record.id, operator, 'name_mismatch', {
        customerNote: '  TEST: check the spelling.  ',
        noteVisible: true,
      });
      expect(rejected.status).toBe('rejected');
      expect(await auth.kycTier(userId)).toBe('none');
      expect(await counts(userId)).toEqual({ cases: 1, events: 2 });
      const [only] = await history(userId);
      expect(only).toMatchObject({
        state: 'rejected',
        version: 2,
        decidedAt: rejected.reviewedAt!.toISOString(),
        reason: { code: 'name_mismatch', text: 'TEST: the name does not match.', guidance: 'TEST: use the name on your ID.' },
        note: 'TEST: check the spelling.',
      });
      expect(only!.history.map((h) => h.state)).toEqual(['submitted', 'rejected']);

      expect(await relay()).toBe(1);
      const sent = bus.emitted('kycRejected');
      expect(sent.map((e) => e.payload)).toEqual([
        { userId, caseId: only!.id, version: 2, reasonCode: 'name_mismatch', rejectedAt: rejected.reviewedAt!.toISOString() },
      ]);
      expect(sent[0]!.idempotencyKey).toBe(`identity.kyc.rejected:${only!.id}:2`);
    });

    it('a retry with the same code returns the stored result; another code is refused kyc.case_state', async () => {
      const userId = await person();
      const operator = await person();
      const record = await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      const first = await reject(record.id, operator);
      const again = await reject(record.id, await person());
      expect(again.reviewedBy).toBe(operator);
      expect(again.reviewedAt?.getTime()).toBe(first.reviewedAt?.getTime());
      await expect(reject(record.id, operator, 'name_mismatch')).rejects.toMatchObject({ code: 'kyc.case_state' });
      await expect(
        reject(record.id, operator, 'document_unreadable', { customerNote: 'TEST: try again', noteVisible: true }),
      ).rejects.toMatchObject({ code: 'kyc.case_state' });
      expect(await counts(userId)).toEqual({ cases: 1, events: 2 });
      expect((await history(userId))[0]!).toMatchObject({ reason: { code: 'document_unreadable' }, note: null });
    });

    it('the check before the approval is spent refuses what the decision would refuse, and passes the same reject again', async () => {
      const userId = await person();
      const operator = await person();
      const same = { reasonCode: 'document_unreadable', customerNote: null, noteVisible: false };
      const open = await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      await expect(auth.assertKycRejectable(open.id, same)).resolves.toBeUndefined();
      await reject(open.id, operator);
      await expect(auth.assertKycRejectable(open.id, same)).resolves.toBeUndefined();
      await expect(auth.assertKycRejectable(open.id, { ...same, reasonCode: 'name_mismatch' })).rejects.toMatchObject({
        code: 'kyc.case_state',
      });
      await expect(auth.assertKycRejectable(open.id, { ...same, customerNote: 'TEST', noteVisible: true })).rejects.toMatchObject({
        code: 'kyc.case_state',
      });
      const full = await auth.submitKyc({ userId, tier: 'full', jurisdiction: 'DE' });
      await auth.approveKycRecord({ recordId: full.id, reviewerId: operator, approvalParties: [] });
      await expect(auth.assertKycRejectable(full.id, same)).rejects.toMatchObject({ code: 'kyc.case_state' });
    });

    it('a note not marked visible never reaches the customer', async () => {
      const userId = await person();
      const record = await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      await reject(record.id, await person(), 'document_unreadable', { customerNote: 'TEST: internal only' });
      expect((await history(userId))[0]!.note).toBeNull();
    });

    it('a resubmission after a reject opens a new case linked to the rejected one', async () => {
      const userId = await person();
      const operator = await person();
      const first = await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      await reject(first.id, operator);
      const second = await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      const [newest, older] = await history(userId);
      expect(newest).toMatchObject({ recordId: second.id, state: 'submitted', followsCaseId: older!.id });
      expect(older).toMatchObject({ recordId: first.id, state: 'rejected' });
      await relay();
      expect(bus.emitted('kycSubmitted').find((e) => e.payload.caseId === newest!.id)?.payload.previousCaseId).toBe(older!.id);
    });

    it('an approval moves the case to approved at once, and the relay announces nothing more for it', async () => {
      const userId = await person();
      const record = await auth.submitKyc({ userId, tier: 'full', jurisdiction: 'DE' });
      await relay();
      bus.reset();
      const approved = await auth.approveKycRecord({ recordId: record.id, reviewerId: await person(), approvalParties: [] });
      expect(await auth.kycTier(userId)).toBe('full');
      const [only] = await history(userId);
      expect(only).toMatchObject({ state: 'approved', version: 2, decidedAt: approved.reviewedAt!.toISOString(), reason: null });
      expect(only!.history.map((h) => h.state)).toEqual(['submitted', 'approved']);
      expect(bus.emitted('kycApproved')).toHaveLength(1);
      expect(await relay()).toBe(0);
      expect(bus.emitted('kycSubmitted')).toHaveLength(0);
    });

    // Catches: an identity check is stored as approved or rejected with nobody answerable for it; the refusal is a CHECK only the database holds.
    it('a decision is stored only with the person who made it and the time they made it', async () => {
      const refusal = { code: '23514', constraint_name: 'kyc_reviewed_by_ck' };
      const userId = await person();
      const [open] = await db.sql<Array<{ id: string }>>`
        INSERT INTO kyc_records (user_id, tier, jurisdiction, status) VALUES (${userId}, 'full', 'DE', 'pending') RETURNING id`;
      const decide = (status: 'approved' | 'rejected', at: Date | null, by: string | null) =>
        db.sql`UPDATE kyc_records SET status = ${status}, reviewed_at = ${at}, reviewed_by = ${by} WHERE id = ${open!.id}`;
      const at = new Date('2026-06-01T00:00:00.000Z');
      for (const status of ['approved', 'rejected'] as const) {
        await expect(decide(status, at, null)).rejects.toMatchObject(refusal);
        await expect(decide(status, at, '   ')).rejects.toMatchObject(refusal);
        await expect(decide(status, null, 'op-1')).rejects.toMatchObject(refusal);
      }
      expect(await db.sql`SELECT status FROM kyc_records WHERE id = ${open!.id}`).toEqual([{ status: 'pending' }]);
      await decide('approved', at, 'op-1');
    });

    it('a record with no case (made before cases) gets one in its own state when it is decided, never announced late', async () => {
      const userId = await person();
      const [legacy] = await db.sql<Array<{ id: string }>>`
        INSERT INTO kyc_records (user_id, tier, jurisdiction, status) VALUES (${userId}, 'basic', 'DE', 'pending') RETURNING id`;
      await reject(legacy!.id, await person());
      const [only] = await history(userId);
      expect(only).toMatchObject({ state: 'rejected', reason: { code: 'document_unreadable' } });
      expect(await relay()).toBe(1);
      expect(bus.emitted('kycSubmitted')).toHaveLength(0);
      expect(bus.emitted('kycRejected')).toHaveLength(1);

      const [old] = await db.sql<Array<{ id: string }>>`
        INSERT INTO kyc_records (user_id, tier, jurisdiction, status, reviewed_at, reviewed_by) VALUES (${userId}, 'full', 'DE', 'rejected', now(), ${await person()}) RETURNING id`;
      await expect(reject(old!.id, await person())).rejects.toMatchObject({ code: 'kyc.case_state' });
    });

    it('a code the owner later removed keeps its code with no text', async () => {
      const userId = await person();
      const record = await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      await reject(record.id, await person());
      const [only] = await auth.listKycCases(
        userId,
        5,
        parseKycRejectReasons(JSON.stringify([{ code: 'other', reason: 'r', guidance: 'g' }])),
      );
      expect(only!.reason).toEqual({ code: 'document_unreadable', text: null, guidance: null });
    });

    it('reads only an existing person, newest first, inside the window', async () => {
      await expect(auth.listKycCases('00000000-0000-4000-8000-000000000000', 5, REASONS)).rejects.toMatchObject({ code: 'auth.not_found' });
      const userId = await person();
      expect(await auth.listKycCases(userId, 5, REASONS)).toEqual([]);
      await expect(auth.listKycCases(userId, 0, REASONS)).rejects.toThrow();
    });

    it('a resubmission follows only a rejected case at the same level', async () => {
      const userId = await person();
      const operator = await person();
      const basic = await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      await reject(basic.id, operator);
      const full = await auth.submitKyc({ userId, tier: 'full', jurisdiction: 'DE' });
      const again = await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      const byRecord = new Map((await history(userId)).map((c) => [c.recordId, c]));
      expect(byRecord.get(full.id)!.followsCaseId).toBeNull();
      expect(byRecord.get(again.id)!.followsCaseId).toBe(byRecord.get(basic.id)!.id);
      await reject(again.id, operator);
      const third = await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      const latest = new Map((await history(userId)).map((c) => [c.recordId, c]));
      expect(latest.get(third.id)!.followsCaseId).toBe(latest.get(again.id)!.id);
    });

    it('an approval whose level lapsed reads expired, with an expired step at the lapse, and nothing is written', async () => {
      const userId = await person();
      const record = await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      await auth.approveKycRecord({ recordId: record.id, reviewerId: await person(), approvalParties: [] });
      const [lapse] = await db.sql<Array<{ at: Date }>>`
        UPDATE kyc_records SET expires_at = now() - interval '1 hour' WHERE id = ${record.id} RETURNING expires_at AS at`;
      const before = await counts(userId);
      const [only] = await history(userId);
      expect(only).toMatchObject({ state: 'expired', version: 3, expiresAt: lapse!.at.toISOString() });
      expect(only!.history).toEqual([
        expect.objectContaining({ version: 1, state: 'submitted' }),
        expect.objectContaining({ version: 2, state: 'approved' }),
        { version: 3, state: 'expired', at: lapse!.at.toISOString() },
      ]);
      expect(await counts(userId)).toEqual(before);
      const [stored] = await db.sql<Array<{ state: string }>>`SELECT state FROM kyc_cases WHERE record_id = ${record.id}`;
      expect(stored!.state).toBe('approved');
    });

    it("the relay sends a case's rows in version order, and one case that fails does not hold the others back", async () => {
      const first = await person();
      const second = await person();
      const operator = await person();
      const a = await auth.submitKyc({ userId: first, tier: 'basic', jurisdiction: 'DE' });
      await reject(a.id, operator);
      await auth.submitKyc({ userId: second, tier: 'basic', jurisdiction: 'DE' });
      const [caseA] = await history(first);
      const failing = {
        publish: (async (...args: Parameters<typeof bus.publish>) => {
          if ((args[1] as { caseId: string }).caseId === caseA!.id) throw new Error('bus down for one case');
          return bus.publish(...args);
        }) as typeof bus.publish,
      };
      await expect(relay(failing)).rejects.toThrow('bus down for one case');
      expect(bus.emitted('kycSubmitted').map((e) => e.payload.userId)).toEqual([second]);
      expect(bus.emitted('kycRejected')).toHaveLength(0);
      bus.reset();
      expect(await relay()).toBe(2);
      const sent = [...bus.emitted('kycSubmitted'), ...bus.emitted('kycRejected')].map((e) => e.idempotencyKey);
      expect(sent).toEqual([`identity.kyc.submitted:${caseA!.id}:1`, `identity.kyc.rejected:${caseA!.id}:2`]);
      expect(await relay()).toBe(0);
    });

    it('a decision does not wait for a publish the relay is stuck in', async () => {
      const userId = await person();
      const record = await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      let release!: () => void;
      let entered!: () => void;
      const inPublish = new Promise<void>((resolve) => (entered = resolve));
      const stuck = {
        publish: (async (...args: Parameters<typeof bus.publish>) => {
          entered();
          await new Promise<void>((resolve) => (release = resolve));
          return bus.publish(...args);
        }) as typeof bus.publish,
      };
      const running = relay(stuck);
      await inPublish;
      const decided = await reject(record.id, await person()).then(() => 'decided');
      release();
      expect(decided).toBe('decided');
      expect(await running).toBe(1);
      expect(await relay()).toBe(1);
      expect(bus.emitted('kycRejected')).toHaveLength(1);
    });

    it('a publish that fails leaves the row unpublished, for the next run to send again', async () => {
      const userId = await person();
      await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      const failing = { publish: async () => Promise.reject(new Error('bus down')) };
      await expect(relay(failing)).rejects.toThrow('bus down');
      expect(await relay()).toBe(1);
      expect(bus.emitted('kycSubmitted')).toHaveLength(1);
    });
  });
}
