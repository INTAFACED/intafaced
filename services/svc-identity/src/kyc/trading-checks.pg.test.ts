import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { kycCapabilitiesOutputSchema } from '@intafaced/contracts/identity-kyc-capabilities';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { AuthService } from '../auth/auth-service.js';
import { CustomerDetailsDesk } from '../controls/customer-details.js';
import { FounderControls } from '../controls/founder-controls.js';
import { sealBirthDate } from './birth-date.js';
import { parseKycCapabilitiesByLevel } from './capabilities.js';
import { parseKycRejectReasons } from './cases.js';
import { parseSanctionsPersonsList, TRADING_CHECKS_REVIEWER, TradingChecksDesk, type SanctionsPersonList } from './trading-checks.js';

function identityTestUrl(): string {
  const raw = process.env.TEST_DATABASE_URL ?? 'postgres://test:test@127.0.0.1:55432/intafaced_test';
  const parsed = new URL(raw);
  if (!parsed.pathname.endsWith('_test')) parsed.pathname = '/intafaced_test';
  return parsed.toString();
}

const DATABASE_URL = identityTestUrl();
const tokenConfig = {
  secret: 'an-identity-trading-checks-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };
const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((name) => name.endsWith('.sql') && !name.endsWith('.down.sql'))
  .sort()
  .map((name) => readFileSync(join(drizzleDir, name), 'utf8'));

const MAP = parseKycCapabilitiesByLevel(
  JSON.stringify({ basic: ['custody_crypto', 'transfer_crypto', 'trade_crypto'], full: ['custody_fiat'] }),
);
const REASONS = parseKycRejectReasons(
  JSON.stringify([{ code: 'compliance_hold', reason: 'TEST: switched off.', guidance: 'TEST: ask Support.' }]),
  'IDENTITY_KYC_CAPABILITY_REASONS',
);
const LIST = parseSanctionsPersonsList(
  JSON.stringify({
    label: 'TEST: trading checks test only',
    entries: [{ legalName: 'TEST Listed Person', dateOfBirth: '1970-01-01', country: 'DE' }],
  }),
  'test',
)!;
const KEY = randomBytes(32);

function storedText(rows: ReadonlyArray<Record<string, unknown>>): string {
  return JSON.stringify(
    rows.map(({ user_id: _userId, ...rest }) =>
      Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, Buffer.isBuffer(v) ? v.toString('latin1') : v])),
    ),
  );
}
const SCREENING_ENV = ['INTAFACED_SANCTIONS_REGIONS', 'INTAFACED_SANCTIONS_LIST_SOURCE', 'INTAFACED_SCREENING_FAIL_CLOSED', 'APP_ENV'];

const available = await postgresAvailable(DATABASE_URL);

if (!available) {
  describe.skip('trading checks (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: DATABASE_URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const saved: Record<string, string | undefined> = {};
  beforeAll(() => {
    for (const k of SCREENING_ENV) saved[k] = process.env[k];
    process.env.INTAFACED_SANCTIONS_REGIONS = 'KP:TEST fixture';
    process.env.INTAFACED_SANCTIONS_LIST_SOURCE = 'TEST fixture for the trading checks test';
    process.env.INTAFACED_SCREENING_FAIL_CLOSED = 'off';
    process.env.APP_ENV = 'test';
  });
  afterAll(async () => {
    for (const k of SCREENING_ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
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
  auth.useKycCapabilities(MAP);
  const desk = (list: SanctionsPersonList | null = LIST, key: Buffer | null = KEY) =>
    new TradingChecksDesk(db.sql, {
      key,
      list,
      capabilities: MAP,
      kycTier: (userId, tx) => auth.kycTier(userId, tx),
    });
  beforeEach(() => bus.reset());

  let n = 0;
  async function person(dateOfBirth: string | null = '1990-05-01') {
    const handle = `tc${process.pid}x${++n}`;
    const session = await auth.register({ handle, email: `${handle}@example.com`, password: 'correct horse battery staple', region: 'DE' });
    if (dateOfBirth) {
      const sealed = sealBirthDate(KEY, dateOfBirth);
      await db.sql`INSERT INTO birth_dates (user_id, ciphertext, nonce) VALUES (${session.userId}, ${sealed.ciphertext}, ${sealed.nonce})`;
    }
    return session.userId;
  }
  const records = (userId: string) =>
    db.sql<Array<{ tier: string; status: string; reviewed_by: string | null; jurisdiction: string }>>`
      SELECT tier, status, reviewed_by, jurisdiction FROM kyc_records WHERE user_id = ${userId}`;
  const checks = (userId: string) => db.sql`SELECT outcome, business_key FROM trading_checks WHERE user_id = ${userId}`;
  const capability = async (userId: string, name = 'trade_crypto') =>
    kycCapabilitiesOutputSchema.parse(await auth.listKycCapabilities(userId, REASONS)).capabilities.find((c) => c.capability === name)!
      .state;
  const refusal = async (promise: Promise<unknown>) =>
    (await promise.then(
      () => ({ code: 'resolved' }),
      (e: { code?: string }) => e,
    )) as { code?: string };

  describe('the trading checks', () => {
    it('a clear grants trading alone (level basic marked for trading), with its case and the trading capability, in one step', async () => {
      const userId = await person();
      const result = await desk().run(userId, { legalName: 'TEST Trader One', country: 'DE', confirmed: true });
      expect(result).toMatchObject({ outcome: 'cleared', fresh: true });
      expect(await auth.kycTier(userId)).toBe('none');
      expect(await auth.kycTradingOnly(userId)).toBe(true);
      expect(await records(userId)).toEqual([
        { tier: 'basic', status: 'approved', reviewed_by: TRADING_CHECKS_REVIEWER, jurisdiction: 'DE' },
      ]);
      expect(await capability(userId)).toBe('active');
      expect(await capability(userId, 'custody_crypto')).toBe('unrequested');
      expect(await capability(userId, 'transfer_crypto')).toBe('unrequested');
      expect(await db.sql`SELECT capability, state FROM kyc_capabilities WHERE user_id = ${userId}`).toEqual([
        { capability: 'trade_crypto', state: 'active' },
      ]);
      expect(await auth.sessionTier(userId)).toEqual({ tier: 'none', tradingCleared: true });
      expect(await db.sql`SELECT state FROM kyc_cases WHERE user_id = ${userId}`).toEqual([{ state: 'approved' }]);
      expect(bus.published.filter((e) => e.subject.endsWith('identity.kyc.approved'))).toEqual([]);
      expect((await desk().read(userId)).state).toBe('cleared');
      const stored = JSON.stringify(await db.sql`SELECT * FROM trading_checks WHERE user_id = ${userId}`);
      expect(stored).not.toContain('Trader');
      const kept = await db.sql<Array<Record<string, unknown>>>`SELECT * FROM birth_dates WHERE user_id = ${userId}`;
      expect(kept).toHaveLength(1);
      expect(storedText(kept)).not.toContain('1990-05-01');
    });

    // Catches: on a busy opening day people who sign up in the same moment lose their checks to each other and can never trade.
    it('everybody who signs up in the same moment is checked', async () => {
      const people = await Promise.all(Array.from({ length: 24 }, () => person()));
      const told = await Promise.all(
        people.map((userId) =>
          desk()
            .run(userId, { legalName: 'TEST Trader One', country: 'DE', confirmed: true })
            .then(
              ({ outcome }) => outcome,
              (err: { code?: string }) => err.code,
            ),
        ),
      );
      expect(told).toEqual(people.map(() => 'cleared'));
    });

    it("a clear never raises the level that Edge's per-request authority read forwards to every service", async () => {
      const userId = await person();
      const [session] = await db.sql<Array<{ id: string }>>`SELECT id FROM sessions WHERE user_id = ${userId} LIMIT 1`;
      const authority = () =>
        new FounderControls(db.sql, null).currentAuthority({ userId, credential: { kind: 'session', sessionId: session!.id } });
      expect(await desk().run(userId, { legalName: 'TEST Trader One', country: 'DE', confirmed: true })).toMatchObject({
        outcome: 'cleared',
      });
      expect(await authority()).toMatchObject({ status: 'eligible', account: { kycTier: 'none' } });
      await db.sql`INSERT INTO kyc_records (user_id, tier, jurisdiction, status, reviewed_by, reviewed_at)
        VALUES (${userId}, 'basic', 'DE', 'approved', 'TEST operator', now())`;
      expect(await authority()).toMatchObject({ status: 'eligible', account: { kycTier: 'basic' } });
    });

    it('the beta lets an account in at the open level, at sign-in and on every request, and what is on record stays', async () => {
      const userId = await person();
      const told = async (openLevel: 'full' | null, who = userId) => {
        const [session] = await db.sql<Array<{ id: string }>>`SELECT id FROM sessions WHERE user_id = ${who} LIMIT 1`;
        auth.useOpenLevel(openLevel);
        const controls = new FounderControls(db.sql, null, { openLevel });
        const request = await controls.currentAuthority({ userId: who, credential: { kind: 'session', sessionId: session!.id } });
        return [(await auth.sessionTier(who)).tier, request.status === 'eligible' && request.account.kycTier];
      };
      expect(await told('full')).toEqual(['full', 'full']);
      expect(await auth.kycTier(userId)).toBe('none');
      expect(await records(userId)).toEqual([]);
      expect(await told(null)).toEqual(['none', 'none']);

      const listed = await person('1970-01-01');
      expect((await desk().run(listed, { legalName: 'TEST Listed Person', country: 'DE', confirmed: true })).outcome).toBe('held');
      expect(await told('full', listed)).toEqual(['none', 'none']);
      auth.useOpenLevel(null);
    });

    it('a freeze stops a person at sign-in and on every request, also where the beta lets everybody in at the open level', async () => {
      const handle = `tc${process.pid}x${++n}`;
      const signIn = { identifier: `${handle}@example.com`, password: 'correct horse battery staple' };
      const session = await auth.register({ handle, email: signIn.identifier, password: signIn.password, region: 'DE' });
      const request = () =>
        new FounderControls(db.sql, null, { openLevel: 'full' }).currentAuthority({
          userId: session.userId,
          credential: { kind: 'session', sessionId: session.sessionId },
        });
      auth.useOpenLevel('full');
      try {
        expect(await request()).toMatchObject({ status: 'eligible', account: { kycTier: 'full' } });
        await db.sql`UPDATE users SET status = 'frozen' WHERE id = ${session.userId}`;
        expect(await request()).toMatchObject({ status: 'denied' });
        await expect(auth.login(signIn)).rejects.toMatchObject({ code: 'auth.account_frozen' });
        await expect(auth.refresh(session.refreshToken)).rejects.toMatchObject({ code: 'auth.account_frozen' });
      } finally {
        auth.useOpenLevel(null);
      }
    });

    it('on the beta an account in the name given at sign-up is the own account, and any other name is refused (project-state decision PR #5589)', async () => {
      const own = await person();
      const outcome = async (userId: string, name: string, openLevel: 'full' | null) =>
        (await new CustomerDetailsDesk(db.sql, new FounderControls(db.sql, null), KEY).holderNameCheck({ userId, name }, openLevel))
          ?.outcome;
      expect(await outcome(own, 'TEST Trader One', 'full')).toBe('unverified');
      await desk().run(own, { legalName: 'TEST Trader One', country: 'DE', confirmed: true });
      expect(await outcome(own, 'test trader one', 'full')).toBe('match');
      expect(await outcome(own, 'TEST Somebody Else', 'full')).toBe('mismatch');
      expect(await outcome(own, 'TEST Trader One', null)).toBe('unverified');

      const listed = await person('1970-01-01');
      expect((await desk().run(listed, { legalName: 'TEST Listed Person', country: 'DE', confirmed: true })).outcome).toBe('held');
      expect(await outcome(listed, 'TEST Listed Person', 'full')).toBe('unverified');
    });

    it('a request submitted before a sanctions hit, or after the held record is rejected, still cannot be approved while held', async () => {
      const userId = await person('1970-01-01');
      const op = '00000000-0000-4000-8000-0000000000aa';
      const earlierFull = await auth.submitKyc({ userId, tier: 'full', jurisdiction: 'DE' });
      await expect(auth.assertKycApprovable(earlierFull.id)).resolves.toBeUndefined();
      const held = await desk().run(userId, { legalName: 'TEST Listed Person', country: 'DE', confirmed: true });
      expect(held.outcome).toBe('held');
      await expect(auth.approveKycRecord({ recordId: earlierFull.id, reviewerId: op, approvalParties: [] })).rejects.toMatchObject({
        code: 'kyc.screening_held',
      });
      await auth.rejectKycRecord({ recordId: held.recordId, reviewerId: op, reasonCode: 'compliance_hold', approvalParties: [] });
      await expect(auth.approveKycRecord({ recordId: earlierFull.id, reviewerId: op, approvalParties: [] })).rejects.toMatchObject({
        code: 'kyc.screening_held',
      });
      expect(await auth.kycTier(userId)).toBe('none');
      await db.sql`UPDATE trading_checks SET outcome = 'cleared' WHERE user_id = ${userId}`;
      await expect(auth.assertKycApprovable(earlierFull.id)).resolves.toBeUndefined();
      const pendingAfter = (await auth.listPendingKyc(200)).find((r) => r.id === earlierFull.id);
      expect(pendingAfter?.screeningHeld).toBe(false);
      await expect(auth.approveKycRecord({ recordId: earlierFull.id, reviewerId: op, approvalParties: [] })).resolves.toMatchObject({
        status: 'approved',
      });
      expect(await auth.kycTier(userId)).toBe('full');
    });

    it('queue and staff cases show screeningHeld while customer cases and status never mention screening', async () => {
      const heldUser = await person('1970-01-01');
      const clearUser = await person('1990-05-01');
      const held = await desk().run(heldUser, { legalName: 'TEST Listed Person', country: 'DE', confirmed: true });
      const heldFull = await auth.submitKyc({ userId: heldUser, tier: 'full', jurisdiction: 'DE' });
      const clearFull = await auth.submitKyc({ userId: clearUser, tier: 'full', jurisdiction: 'DE' });

      const queue = await auth.listPendingKyc(200);
      expect(queue.find((r) => r.id === held.recordId)?.screeningHeld).toBe(true);
      expect(queue.find((r) => r.id === heldFull.id)?.screeningHeld).toBe(true);
      expect(queue.find((r) => r.id === clearFull.id)?.screeningHeld).toBe(false);

      const staffCases = await auth.listKycCasesForStaff(heldUser, 50, REASONS);
      expect(staffCases).toHaveLength(2);
      expect(staffCases.every((c) => c.screeningHeld === true)).toBe(true);
      const clearStaffCases = await auth.listKycCasesForStaff(clearUser, 50, REASONS);
      expect(clearStaffCases).toHaveLength(1);
      expect(clearStaffCases[0]!.screeningHeld).toBe(false);

      const customerCases = await auth.listKycCases(heldUser, 50, REASONS);
      expect(customerCases).toHaveLength(2);
      for (const c of customerCases) {
        expect(c).not.toHaveProperty('screeningHeld');
        expect(JSON.stringify(c)).not.toMatch(/screen|sanction|match|held/i);
      }
      const customerRecords = await auth.listKycRecords(heldUser, 50);
      for (const r of customerRecords) {
        expect(r).not.toHaveProperty('screeningHeld');
      }
    });

    it('a listed person who types another country is still held', async () => {
      const userId = await person('1970-01-01');
      const err = await refusal(desk().run(userId, { legalName: 'TEST Listed Person', country: 'FR', confirmed: true }));
      expect(err.code).toBe('kyc.country_mismatch');
      expect(await auth.kycTier(userId)).toBe('none');
      expect(await records(userId)).toEqual([]);
      const held = await desk().run(userId, { legalName: 'TEST Listed Person', country: 'DE', confirmed: true });
      expect(held).toMatchObject({ outcome: 'held', fresh: true });
      expect(await records(userId)).toEqual([{ tier: 'basic', status: 'pending', reviewed_by: null, jurisdiction: 'DE' }]);
      expect(await auth.kycTier(userId)).toBe('none');
    });

    it('with the owner list blank, refuses kyc.screening_list_unset and writes nothing', async () => {
      const userId = await person();
      const err = await refusal(desk(null).run(userId, { legalName: 'TEST Trader Two', country: 'DE', confirmed: true }));
      expect(err.code).toBe('kyc.screening_list_unset');
      expect(await records(userId)).toEqual([]);
      expect(await checks(userId)).toEqual([]);
      expect(await auth.kycTier(userId)).toBe('none');
    });

    it('a repeat answers the first outcome by its business key and never screens again', async () => {
      const userId = await person('1970-01-01');
      const first = await desk().run(userId, { legalName: 'TEST Listed Person', country: 'DE', confirmed: true });
      const again = await desk().run(userId, { legalName: 'TEST Someone Else', country: 'DE', confirmed: true });
      expect(again).toEqual({ outcome: 'held', recordId: first.recordId, fresh: false });
      const other = await person();
      const both = await Promise.all([
        desk().run(other, { legalName: 'TEST Trader Three', country: 'DE', confirmed: true }),
        desk().run(other, { legalName: 'TEST Trader Three', country: 'DE', confirmed: true }),
      ]);
      expect(both.map((r) => r.outcome)).toEqual(['cleared', 'cleared']);
      expect(both[0]!.recordId).toBe(both[1]!.recordId);
      expect(await records(other)).toHaveLength(1);
      expect(await checks(other)).toEqual([{ outcome: 'cleared', business_key: `kyc:trading-checks:${other}` }]);
    });

    it('a new list is held against everybody already cleared: a hit ends what they had and opens a case, and nobody else notices', async () => {
      const listOf = (...names: string[]) =>
        parseSanctionsPersonsList(
          JSON.stringify({
            label: 'TEST: a later list',
            entries: names.map((legalName) => ({ legalName, dateOfBirth: '1990-05-01', country: 'DE' })),
          }),
          'test',
        )!;
      await db.sql`DELETE FROM trading_checks`;
      const [listed, other] = [await person(), await person()];
      await desk().run(listed, { legalName: 'TEST Later Listed', country: 'DE', confirmed: true });
      await desk().run(other, { legalName: 'TEST Never Listed', country: 'DE', confirmed: true });
      const full = await auth.submitKyc({ userId: listed, tier: 'full', jurisdiction: 'DE' });
      await auth.approveKycRecord({ recordId: full.id, reviewerId: '00000000-0000-4000-8000-0000000000aa', approvalParties: [] });
      expect(await desk().screenAgain()).toEqual({ screened: 0, held: 0, unreadable: 0 });

      const later = desk(listOf('test later-listed', 'TEST Unknown'));
      const both = await Promise.all([later.screenAgain(), later.screenAgain()]);
      expect(both.reduce((n, r) => n + r.screened, 0)).toBe(2);
      expect(both.reduce((n, r) => n + r.held, 0)).toBe(1);

      expect((await later.read(listed)).state).toBe('held');
      expect(await auth.sessionTier(listed)).toEqual({ tier: 'none', tradingCleared: false });
      expect(await capability(listed)).toBe('pending');
      const waiting = (await auth.listPendingKyc(200)).filter((r) => r.userId === listed);
      expect(waiting).toMatchObject([{ tier: 'basic', screeningHeld: true }]);
      expect(await db.sql`SELECT state FROM kyc_cases WHERE record_id = ${waiting[0]!.id}`).toEqual([{ state: 'submitted' }]);

      expect((await later.read(other)).state).toBe('cleared');
      expect(await auth.sessionTier(other)).toEqual({ tier: 'none', tradingCleared: true });
      expect(await records(other)).toHaveLength(1);
      // The same people in another order are the same list, and a person who is held stays held when a list forgets them.
      expect(await desk(listOf('TEST Unknown', 'TEST Later Listed')).screenAgain()).toEqual({ screened: 0, held: 0, unreadable: 0 });
      expect(await desk(listOf('TEST Unknown')).screenAgain()).toEqual({ screened: 1, held: 0, unreadable: 0 });
      expect((await later.read(listed)).state).toBe('held');
    });

    // Catches: somebody the new list can't be held against, because their record doesn't open, and nobody ever hears of it.
    it('somebody whose record does not open is kept for the alarm until it opens again', async () => {
      await db.sql`DELETE FROM trading_checks`;
      const userId = await person();
      await desk().run(userId, { legalName: 'TEST Unread', country: 'DE', confirmed: true });
      await db.sql`UPDATE trading_checks SET screened_list = 'an older one'`;
      const [kept] = await db.sql<Array<{ nonce: Buffer }>>`SELECT name_nonce AS nonce FROM trading_checks`;
      const since = async () => (await db.sql<Array<{ at: Date | null }>>`SELECT unreadable_since AS at FROM trading_checks`)[0]!.at;
      await db.sql`UPDATE trading_checks SET name_nonce = ${Buffer.alloc(kept!.nonce.length)}`;
      expect(await desk().screenAgain()).toEqual({ screened: 0, held: 0, unreadable: 1 });
      const first = await since();
      expect(first).toBeInstanceOf(Date);
      await desk().screenAgain();
      expect(await since()).toEqual(first);
      await db.sql`UPDATE trading_checks SET name_nonce = ${kept!.nonce}`;
      expect(await desk().screenAgain()).toEqual({ screened: 1, held: 0, unreadable: 0 });
      expect(await since()).toBeNull();
    });

    // Catches: the founders' alarm ringing on for somebody who closed their account, or for a list that is today's again.
    it('whoever closes their account is not kept for the alarm, and is again once it is reopened', async () => {
      await db.sql`DELETE FROM trading_checks`;
      const userId = await person();
      await desk().run(userId, { legalName: 'TEST Unread', country: 'DE', confirmed: true });
      const [kept] = await db.sql<Array<{ nonce: Buffer }>>`SELECT name_nonce AS nonce FROM trading_checks`;
      await db.sql`UPDATE trading_checks SET name_nonce = ${Buffer.alloc(kept!.nonce.length)}`;
      const marked = async () => (await db.sql`SELECT 1 FROM trading_checks WHERE unreadable_since IS NOT NULL`).length;
      const status = (to: string) => db.sql`UPDATE users SET status = ${to} WHERE id = ${userId}`;
      const newer = desk({ ...LIST, entries: [{ legalName: 'test unknown', dateOfBirth: '1990-01-01', country: 'DE' }] });

      await newer.screenAgain();
      expect(await marked()).toBe(1);
      await status('closed');
      expect(await newer.screenAgain()).toEqual({ screened: 0, held: 0, unreadable: 0 });
      expect(await marked()).toBe(0);
      for (const open of ['active', 'frozen']) {
        await status(open);
        expect(await newer.screenAgain()).toEqual({ screened: 0, held: 0, unreadable: 1 });
        expect(await marked()).toBe(1);
      }
      await desk().screenAgain();
      expect(await marked()).toBe(0);
    });

    it('refuses without the country confirmed, without a date of birth, without the key, or for a level already held', async () => {
      const userId = await person();
      expect((await refusal(desk().run(userId, { legalName: 'TEST Trader', country: 'DE', confirmed: false }))).code).toBe(
        'kyc.country_unconfirmed',
      );
      expect((await refusal(desk().run(userId, { legalName: 'TEST Trader', country: 'ZZ', confirmed: true }))).code).toBe(
        'kyc.country_invalid',
      );
      expect((await refusal(desk(LIST, null).run(userId, { legalName: 'TEST Trader', country: 'DE', confirmed: true }))).code).toBe(
        'kyc.trading_checks_unconfigured',
      );
      const noBirth = await person(null);
      expect((await refusal(desk().run(noBirth, { legalName: 'TEST Trader', country: 'DE', confirmed: true }))).code).toBe(
        'kyc.date_of_birth_unknown',
      );
      expect(await records(noBirth)).toEqual([]);
      const verified = await person();
      const record = await auth.submitKyc({ userId: verified, tier: 'basic', jurisdiction: 'DE' });
      await auth.approveKycRecord({ recordId: record.id, reviewerId: '00000000-0000-4000-8000-0000000000aa', approvalParties: [] });
      expect((await refusal(desk().run(verified, { legalName: 'TEST Trader', country: 'DE', confirmed: true }))).code).toBe(
        'kyc.level_held',
      );
      expect(await auth.kycTradingOnly(verified)).toBe(false);
    });
  });
}
