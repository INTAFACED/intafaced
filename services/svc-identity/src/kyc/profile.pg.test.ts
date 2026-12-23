import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { AuthService } from '../auth/auth-service.js';
import { KycDocumentStore } from './document-store.js';
import { KycProfileDesk, parseKycDocumentTypes, parseKycUploadCaps } from './profile.js';
import { KycSelfieDesk } from './selfie.js';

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

const KEY = randomBytes(32);
const TYPES = parseKycDocumentTypes(JSON.stringify({ DE: [{ type: 'passport', label: 'TEST: Passport', originalRequired: true }] }));
const CAPS = parseKycUploadCaps({ IDENTITY_KYC_UPLOAD_MAX_BYTES: '1024', IDENTITY_KYC_UPLOAD_TYPES: 'image/png' });

const available = await postgresAvailable(DATABASE_URL);

if (!available) {
  describe.skip('Guided verification (Postgres unavailable)', () => {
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
  const vault = new KycDocumentStore(db.sql, KEY.toString('base64'));
  const desk = new KycProfileDesk(db.sql, KEY, { documentTypes: TYPES, uploadCaps: CAPS, vault, submit: (input) => auth.submitKyc(input) });
  let n = 0;
  async function person() {
    const handle = `gp${process.pid}x${++n}`;
    const session = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
    return session.userId;
  }
  const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const fill = async (userId: string) => {
    let d = await desk.start(userId, 'basic');
    d = await desk.saveStep(userId, { step: 'residence', version: d.version, fields: { residence: 'DE', nationality: 'DE' } });
    d = await desk.saveStep(userId, {
      step: 'identity',
      version: d.version,
      fields: { legalName: 'TEST Anna Muster', localName: null, dateOfBirth: '1990-01-31' },
    });
    d = await desk.saveStep(userId, {
      step: 'document',
      version: d.version,
      fields: { documentType: 'passport', documentNumber: 'TEST123' },
    });
    d = await desk.saveStep(userId, {
      step: 'address',
      version: d.version,
      fields: { addressLine: 'TEST Str. 1', city: 'Berlin', postalCode: '10115' },
    });
    return desk.upload(userId, { version: d.version, contentType: 'image/png', bytes: PNG });
  };

  describe('Guided verification', () => {
    // Catches: a phone link for a selfie that works twice, after its time, or for another person's account; the router tests only mock these refusals.
    it('a phone link takes one selfie, for the person who made it, before it ends', async () => {
      const [userId, other] = [await person(), await person()];
      const selfies = new KycSelfieDesk(db.sql, { handoffTtlSeconds: 60, recheckFor: null, uploadCaps: CAPS, vault });
      const photo = { contentType: 'image/png', bytes: PNG };
      const kept = async () => (await db.sql`SELECT id FROM kyc_selfies`).length;

      const first = await selfies.startHandoff(userId);
      await expect(selfies.submit(other, { ...photo, handoff: first.token })).rejects.toMatchObject({ code: 'kyc.handoff_unknown' });
      const second = await selfies.startHandoff(userId);
      await expect(selfies.submit(userId, { ...photo, handoff: first.token })).rejects.toMatchObject({ code: 'kyc.handoff_expired' });
      expect(await kept()).toBe(0);
      await expect(selfies.submit(userId, { ...photo, handoff: second.token })).resolves.toMatchObject({ via: 'handoff' });
      await expect(selfies.submit(userId, { ...photo, handoff: second.token })).rejects.toMatchObject({ code: 'kyc.handoff_used' });
      expect(await kept()).toBe(1);
    });

    it('an over-size or unlisted photo is refused with the cap and stores nothing', async () => {
      const userId = await person();
      const d = await desk.start(userId, 'basic');
      await expect(
        desk.upload(userId, { version: d.version, contentType: 'image/png', bytes: Buffer.alloc(1025, 1) }),
      ).rejects.toMatchObject({
        code: 'kyc.upload_too_large',
        details: { maxBytes: 1024 },
      });
      await expect(desk.upload(userId, { version: d.version, contentType: 'image/gif', bytes: PNG })).rejects.toMatchObject({
        code: 'kyc.upload_type',
      });
      const [docs] = await db.sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM kyc_documents WHERE user_id = ${userId}`;
      expect(docs!.n).toBe(0);
      const unset = new KycProfileDesk(db.sql, KEY, {
        documentTypes: TYPES,
        uploadCaps: null,
        vault,
        submit: () => Promise.reject(new Error('no')),
      });
      await expect(unset.upload(userId, { version: d.version, contentType: 'image/png', bytes: PNG })).rejects.toMatchObject({
        code: 'kyc.upload_caps_unset',
      });
    });

    it('with no key every door refuses and nothing is stored', async () => {
      const userId = await person();
      const keyless = new KycProfileDesk(db.sql, null, {
        documentTypes: TYPES,
        uploadCaps: CAPS,
        vault,
        submit: () => Promise.reject(new Error('no')),
      });
      await expect(keyless.read(userId)).rejects.toMatchObject({ code: 'kyc.profile_unconfigured' });
      await expect(keyless.start(userId, 'basic')).rejects.toMatchObject({ code: 'kyc.profile_unconfigured' });
      const [row] = await db.sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM kyc_profile_drafts WHERE user_id = ${userId}`;
      expect(row!.n).toBe(0);
    });

    it('a draft changed while its request was opening is not marked sent; the request stands and a resend says so', async () => {
      const userId = await person();
      const ready = await fill(userId);
      const racing = new KycProfileDesk(db.sql, KEY, {
        documentTypes: TYPES,
        uploadCaps: CAPS,
        vault,
        submit: async (input) => {
          await db.sql`UPDATE kyc_profile_drafts SET version = version + 1 WHERE user_id = ${input.userId}`;
          return auth.submitKyc(input);
        },
      });
      await expect(racing.submit(userId, ready.version)).rejects.toMatchObject({ code: 'kyc.profile_version' });
      const after = (await desk.read(userId)).draft!;
      expect(after.recordId).toBeNull();
      const resent = await desk.submit(userId, after.version);
      const [count] = await db.sql<Array<{ n: number }>>`SELECT count(*)::int AS n FROM kyc_records WHERE user_id = ${userId}`;
      expect(count!.n).toBe(1);
      expect((await desk.read(userId)).draft).toMatchObject({ recordId: resent.recordId });
      const opened = await desk.getSubmissionFor(resent.recordId, {
        kind: 'compliance',
        operatorId: '22222222-2222-4222-8222-222222222222',
      });
      expect(opened).toMatchObject({ recordId: resent.recordId, userId, tier: 'basic', fields: { legalName: 'TEST Anna Muster' } });
    });

    it('keeps each sent profile per request under a fresh nonce after starting a new guided request (#6596)', async () => {
      const userId = await person();
      const ready1 = await fill(userId);
      const sent1 = await desk.submit(userId, ready1.version);
      const [subTable] = await db.sql<Array<{ n: number }>>`
        SELECT count(*)::int AS n FROM information_schema.tables
        WHERE table_schema = current_schema() AND table_name = 'kyc_profile_submissions'`;
      expect(subTable!.n, 'per-request sealed profile table must exist').toBe(1);
      const [draftRow] = await db.sql<Array<{ ciphertext: Buffer; nonce: Buffer }>>`
        SELECT ciphertext, nonce FROM kyc_profile_drafts WHERE user_id = ${userId}`;
      const [sub1Raw] = await db.sql<Array<{ ciphertext: Buffer; nonce: Buffer }>>`
        SELECT ciphertext, nonce FROM kyc_profile_submissions WHERE record_id = ${sent1.recordId}`;
      expect(sub1Raw).toBeDefined();
      expect(sub1Raw!.ciphertext.toString('latin1')).not.toContain('Anna');
      expect(sub1Raw!.ciphertext.toString('latin1')).not.toContain('TEST123');
      expect(sub1Raw!.nonce.equals(draftRow!.nonce)).toBe(false);
      expect(sub1Raw!.ciphertext.equals(draftRow!.ciphertext)).toBe(false);

      let d2 = await desk.start(userId, 'full');
      expect(d2).toMatchObject({ tier: 'full', step: 1, recordId: null, fields: { legalName: null } });
      d2 = await desk.saveStep(userId, { step: 'residence', version: d2.version, fields: { residence: 'DE', nationality: 'AT' } });
      d2 = await desk.saveStep(userId, {
        step: 'identity',
        version: d2.version,
        fields: { legalName: 'TEST Anna Zweite', localName: 'TEST Анна', dateOfBirth: '1991-02-28' },
      });
      d2 = await desk.saveStep(userId, {
        step: 'document',
        version: d2.version,
        fields: { documentType: 'passport', documentNumber: 'TEST999' },
      });
      d2 = await desk.saveStep(userId, {
        step: 'address',
        version: d2.version,
        fields: { addressLine: 'TEST Allee 2', city: 'Munich', postalCode: '80331' },
      });
      const ready2 = await desk.upload(userId, {
        version: d2.version,
        contentType: 'image/png',
        bytes: Buffer.concat([PNG, Buffer.from([2])]),
      });
      const sent2 = await desk.submit(userId, ready2.version);
      expect(sent2.recordId).not.toBe(sent1.recordId);

      const reader = { kind: 'compliance' as const, operatorId: '22222222-2222-4222-8222-222222222222' };
      const opened1 = await desk.getSubmissionFor(sent1.recordId, reader);
      expect(opened1.submittedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(opened1).toMatchObject({
        recordId: sent1.recordId,
        userId,
        tier: 'basic',
        fields: {
          residence: 'DE',
          nationality: 'DE',
          legalName: 'TEST Anna Muster',
          localName: null,
          dateOfBirth: '1990-01-31',
          documentType: 'passport',
          documentNumber: 'TEST123',
          addressLine: 'TEST Str. 1',
          city: 'Berlin',
          postalCode: '10115',
          documentId: ready1.fields.documentId,
        },
      });
      const opened2 = await desk.getSubmissionFor(sent2.recordId, reader);
      expect(opened2.submittedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      expect(opened2).toMatchObject({
        recordId: sent2.recordId,
        userId,
        tier: 'full',
        fields: {
          residence: 'DE',
          nationality: 'AT',
          legalName: 'TEST Anna Zweite',
          localName: 'TEST Анна',
          dateOfBirth: '1991-02-28',
          documentType: 'passport',
          documentNumber: 'TEST999',
          addressLine: 'TEST Allee 2',
          city: 'Munich',
          postalCode: '80331',
          documentId: ready2.fields.documentId,
        },
      });
    });

    it('getSubmissionFor refuses missing records, plain-form requests, blank key, missing reader and unreadable rows', async () => {
      const userId = await person();
      const reader = { kind: 'compliance' as const, operatorId: '22222222-2222-4222-8222-222222222222' };
      await expect(desk.getSubmissionFor('99999999-9999-4999-8999-999999999999', reader)).rejects.toMatchObject({
        code: 'kyc.profile_not_found',
      });
      const plain = await auth.submitKyc({ userId, tier: 'basic', jurisdiction: 'DE' });
      await expect(desk.getSubmissionFor(plain.id, reader)).rejects.toMatchObject({ code: 'kyc.profile_not_found' });

      const keyless = new KycProfileDesk(db.sql, null, {
        documentTypes: TYPES,
        uploadCaps: CAPS,
        vault,
        submit: () => Promise.reject(new Error('no')),
      });
      expect(() => keyless.assertConfigured()).toThrow(/KYC document key/);
      await expect(keyless.getSubmissionFor(plain.id, { kind: 'compliance', operatorId: '' })).rejects.toMatchObject({
        code: 'kyc.profile_unconfigured',
      });

      await expect(desk.getSubmissionFor(plain.id, { kind: 'compliance', operatorId: '   ' })).rejects.toMatchObject({
        code: 'kyc.profile_reader_missing',
      });

      const user2 = await person();
      const ready = await fill(user2);
      const sent = await desk.submit(user2, ready.version);
      await db.sql`UPDATE kyc_profile_submissions SET key_id = 'v0' WHERE record_id = ${sent.recordId}`;
      await expect(desk.getSubmissionFor(sent.recordId, reader)).rejects.toMatchObject({ code: 'kyc.profile_unreadable' });
    });
  });
}
