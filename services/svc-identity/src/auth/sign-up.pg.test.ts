import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Context } from '@intafaced/contracts';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { AuthService } from './auth-service.js';
import { ageOn, countryCode } from './sign-up.js';
import { openBirthDate } from '../kyc/birth-date.js';
import { parseKycCapabilitiesByLevel } from '../kyc/capabilities.js';
import { TradingChecksDesk, type SanctionsPersonList } from '../kyc/trading-checks.js';
import { verifyAccessToken } from '@intafaced/auth';
import { stubActionApprovals } from './privileged-dual-control.js';
import { createIdentityRouter } from '../router.js';
import { RankService } from '../rank/rank-service.js';

/**
 * Sign-up by email (I-signin-sessions-18, I-kyc-compliance-06, J-identity-01): the one email door mails a new address and
 * a known one the same way, a new address's right code makes no account but a ticket, and the details then make it, with
 * the trading checks run before the first session. Every number in this file is a TEST fixture, not an owner setting.
 */

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@127.0.0.1:15491/intafaced_test';
const PASSWORD = 'a long enough sign-up passphrase';
const CODES = {
  codeTtlSeconds: 600,
  maxAttempts: 3,
  resendSeconds: 60,
  requestMax: 4,
  requestWindowSeconds: 3600,
  sourceRequestMax: 100,
} as const;
const KEY = randomBytes(32);
const POLICY = { minAgeYears: 18, closedCountries: ['AQ'], birthDateKey: KEY } as const;
const HOUR = 3_600_000;
const T0 = Date.parse('2026-10-22T09:00:00.000Z');

const drizzleDir = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'drizzle');
const migrations = readdirSync(drizzleDir)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzleDir, f), 'utf8'));

const tokenConfig = {
  secret: 'an-identity-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: 'http://localhost:3000' };
const LIST: SanctionsPersonList = {
  label: 'TEST list',
  entries: [{ legalName: 'test listed person', dateOfBirth: '1970-01-01', country: 'DE' }],
};
const CAPABILITIES = parseKycCapabilitiesByLevel('{"basic":["trade_crypto"]}');
const anonContext: Context = { principal: null, service: null, region: 'DE', requestId: 'req-signup' };

describe('sign-up eligibility helpers', () => {
  it('reads whole years in UTC and refuses dates that are not real or are in the future', () => {
    const now = new Date(T0);
    expect(ageOn('2008-10-22', now)).toBe(18);
    expect(ageOn('2008-10-23', now)).toBe(17);
    expect(ageOn('2008-02-30', now)).toBeUndefined();
    expect(ageOn('2030-01-01', now)).toBeUndefined();
    expect(ageOn('22/10/2008', now)).toBeUndefined();
  });

  it('takes real ISO countries only', () => {
    expect(countryCode('de')).toBe('DE');
    expect(countryCode('ZZ')).toBeUndefined();
    expect(countryCode('EU')).toBeUndefined();
    expect(countryCode('QQ')).toBeUndefined();
    expect(countryCode('D')).toBeUndefined();
  });
});

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('sign-up (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDb = await createTestDb({
    service: 'identity',
    url: URL,
    migrations: migrations.map((body) => (schema: string) => rewriteSchemaSql(body, 'identity', schema)),
  });
  const bus = new MemoryEventBus('svc-identity');
  const rank = new RankService(db.sql, bus);
  const auth = new AuthService(
    db.sql,
    bus,
    rank,
    tokenConfig,
    webauthnConfig,
    randomBytes(32).toString('base64'),
    undefined,
    undefined,
    25,
  );
  auth.useLogger({ warn: () => undefined });
  const desk = (list: SanctionsPersonList | null) =>
    new TradingChecksDesk(db.sql, { key: KEY, list, capabilities: CAPABILITIES, kycTier: (id, tx) => auth.kycTier(id, tx) });
  const routerWith = (options: Partial<Parameters<typeof createIdentityRouter>[2]> = {}) =>
    createIdentityRouter(auth, rank, {
      registrationOpen: true,
      actionApprovals: stubActionApprovals(),
      tradingChecks: desk(LIST),
      ...options,
    });
  const router = routerWith();
  const anon = () => router.createCaller(anonContext);

  const sent: Array<{ email: string; code: string; purpose?: string }> = [];
  let nowMs = T0;
  let counter = 0;
  const unique = () => `su${process.pid}x${++counter}`;
  const saved: Record<string, string | undefined> = {};
  const SCREENING_ENV = [
    'INTAFACED_SANCTIONS_REGIONS',
    'INTAFACED_SANCTIONS_LIST_SOURCE',
    'INTAFACED_SCREENING_FAIL_CLOSED',
    'APP_ENV',
    'INTAFACED_UNSIGNED_SANCTIONS_ROWS',
  ];

  const newEmail = () => `${unique()}@example.com`;
  const details = (over: Record<string, unknown> = {}) => ({
    legalName: 'TEST Clear Person',
    password: PASSWORD,
    country: 'DE',
    usPerson: false,
    dateOfBirth: '1990-05-01',
    accountType: 'individual' as const,
    ...over,
  });
  /** The email door with the mailed code entered: the new address's ticket. */
  const prove = async (email = newEmail()) => {
    const { flowId } = await anon().auth.loginCodeRequest({ identifier: email });
    const opened = await anon().auth.loginWithCode({ flowId, code: sent.at(-1)!.code });
    if (!('next' in opened)) throw new Error(`${email} already has an account`);
    return { email, flowId: opened.flowId, ticket: opened.ticket };
  };
  const signUp = async (over: Record<string, unknown> = {}, email?: string) =>
    anon().auth.signUpFinish({ ...(await prove(email)), ...details(over) });
  const refusal = async (promise: Promise<unknown>) => {
    const err = (await promise.then(
      () => undefined,
      (e: unknown) => e,
    )) as { code?: string; cause?: { code?: string; details?: { retryAfterSeconds?: number } } } | undefined;
    expect(err).toBeDefined();
    return { trpc: err!.code, code: err!.cause?.code, retryAfterSeconds: err!.cause?.details?.retryAfterSeconds };
  };
  const count = async (table: string) => (await db.sql.unsafe<Array<{ n: number }>>(`SELECT count(*)::int AS n FROM ${table}`))[0]!.n;
  const rows = async () => ({
    users: await count('users'),
    flows: await count('auth_flows'),
    outbox: await count('mail_outbox'),
  });

  beforeAll(() => {
    for (const k of SCREENING_ENV) saved[k] = process.env[k];
    // A TEST screening list naming one region, read as a list on a test stack (APP_ENV test, fail-closed off).
    process.env.INTAFACED_SANCTIONS_REGIONS = 'KP:TEST fixture';
    process.env.INTAFACED_SANCTIONS_LIST_SOURCE = 'TEST fixture for the sign-up test';
    process.env.INTAFACED_SCREENING_FAIL_CLOSED = 'off';
    process.env.APP_ENV = 'test';
    // Keep the unsigned config rows out, so the blank-list case below still proves the blank-list refusal.
    process.env.INTAFACED_UNSIGNED_SANCTIONS_ROWS = 'off';
  });
  beforeEach(async () => {
    bus.reset();
    sent.length = 0;
    nowMs = T0;
    auth.usePasswordResetMail({
      async send(message) {
        sent.push(message);
      },
    });
    auth.usePasswordResetPolicy({ subjectKey: 'test-only-flow-subject-key-0123456789abcdef' });
    auth.useSignUpPolicy(POLICY);
    auth.useLoginCodePolicy(CODES);
    auth.useMailRelayTrigger(async () => void (await auth.drainMailOutbox()));
    auth.usePasswordResetClock(() => new Date(nowMs));
    await db.truncateAll();
    await rank.seedTiers();
  });
  afterAll(async () => {
    for (const k of SCREENING_ENV) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    await db.drop();
  });

  describe('sign-up', () => {
    it('a new address: its code makes no account and no session, and the details then make one with the email proved', async () => {
      const email = newEmail();
      const asked = await anon().auth.loginCodeRequest({ identifier: email });
      expect(asked).toEqual({ accepted: true, flowId: expect.any(String), resendAfterSeconds: 60 });
      expect(sent).toEqual([expect.objectContaining({ email, purpose: 'signup-code', code: expect.stringMatching(/^\d{6}$/) })]);
      const code = sent[0]!.code;
      // The code is only in the mail: the flow keeps a keyed hash, the outbox row was cleared on claim.
      expect(JSON.stringify(await db.sql`SELECT * FROM auth_flows`)).not.toContain(code);
      expect(JSON.stringify(await db.sql`SELECT * FROM mail_outbox`)).not.toContain(code);

      // Pasted in two halves, as a mail or a phone shows it, it is the same code.
      const opened = await anon().auth.loginWithCode({ flowId: asked.flowId, code: `${code.slice(0, 3)} ${code.slice(3)}` });
      expect(opened).toEqual({ next: 'about_you', flowId: expect.any(String), ticket: expect.any(String) });
      if (!('next' in opened)) throw new Error('unreachable');
      expect(await count('users')).toBe(0);
      // Only the caller holds the ticket, and the code is spent.
      expect(JSON.stringify(await db.sql`SELECT * FROM auth_flows`)).not.toContain(opened.ticket);
      expect((await refusal(anon().auth.loginWithCode({ flowId: asked.flowId, code }))).code).toBe('auth.code_invalid');

      const input = { flowId: opened.flowId, ticket: opened.ticket, email, ...details() };
      const session = await anon().auth.signUpFinish(input);
      expect(session).toMatchObject({ accessToken: expect.any(String), accountType: 'individual', trading: { state: 'cleared' } });
      const [user] = await db.sql<Array<{ handle: string; email: string; email_verified_at: Date | null }>>`
        SELECT handle, email, email_verified_at FROM users WHERE id = ${session.userId}`;
      expect(user).toMatchObject({ handle: expect.stringMatching(/^trader_[0-9a-f]{12}$/), email });
      expect(user!.email_verified_at).not.toBeNull();
      expect(await db.sql`SELECT region FROM profiles WHERE user_id = ${session.userId}`).toEqual([{ region: 'DE' }]);
      expect(bus.published.some((e) => e.subject.endsWith('identity.user.created'))).toBe(true);
      await expect(anon().auth.login({ identifier: email, password: PASSWORD })).resolves.toMatchObject({ userId: session.userId });
      // The ticket makes one account, however often it is sent.
      expect((await refusal(anon().auth.signUpFinish(input))).code).toBe('identity.signup_code_used');
      expect(await count('users')).toBe(1);
    });

    it('the first session already carries the trading clear, with no second sign-in (J-cex-spot-01 #3)', async () => {
      const { accessToken, trading } = await signUp();
      expect(trading).toEqual({ state: 'cleared' });
      expect(await verifyAccessToken(accessToken, tokenConfig)).toMatchObject({ trd: true });
    });

    it('a sanctions match holds the account, and a blank list clears nothing; both make the account and sign it in', async () => {
      const held = await signUp({ legalName: 'TEST Listed-Person', dateOfBirth: '1970-01-01' });
      expect(held.trading).toEqual({ state: 'held' });
      expect((await verifyAccessToken(held.accessToken, tokenConfig)).trd).not.toBe(true);

      const blank = await routerWith({ tradingChecks: desk(null) })
        .createCaller(anonContext)
        .auth.signUpFinish({ ...(await prove()), ...details() });
      expect(blank.trading).toEqual({ state: 'not_run', code: 'kyc.screening_list_unset' });
      expect((await verifyAccessToken(blank.accessToken, tokenConfig)).trd).not.toBe(true);
      expect(await db.sql`SELECT id FROM kyc_records WHERE user_id = ${blank.userId}`).toEqual([]);
    });

    it('a ticket finishes only the address it proved, and only for an hour', async () => {
      const proved = await prove();
      expect((await refusal(anon().auth.signUpFinish({ ...proved, email: newEmail(), ...details() }))).code).toBe(
        'identity.signup_expired',
      );
      expect((await refusal(anon().auth.signUpFinish({ ...proved, ticket: 'x'.repeat(43), ...details() }))).code).toBe(
        'identity.signup_expired',
      );
      nowMs += HOUR;
      expect((await refusal(anon().auth.signUpFinish({ ...proved, ...details() }))).code).toBe('identity.signup_expired');
      expect(await count('users')).toBe(0);
    });

    it('two finishes at once make one account', async () => {
      const input = { ...(await prove()), ...details() };
      const answers = await Promise.allSettled([anon().auth.signUpFinish(input), anon().auth.signUpFinish(input)]);
      expect(answers.map((a) => a.status).sort()).toEqual(['fulfilled', 'rejected']);
      expect(await count('users')).toBe(1);
    });

    it('closed with an invited list: a listed address makes its account and nobody else does (#9167)', async () => {
      const invited = newEmail();
      const listed = routerWith({ registrationOpen: false, registrationAllowlist: new Set([invited]) }).createCaller(anonContext);
      const stranger = await prove();
      expect((await refusal(listed.auth.signUpFinish({ ...stranger, ...details() }))).code).toBe('identity.registration_closed');
      expect(await count('users')).toBe(0);
      // Nothing was spent: the same ticket makes the account once registration opens.
      await expect(anon().auth.signUpFinish({ ...stranger, ...details() })).resolves.toMatchObject({ userId: expect.any(String) });
      const session = await listed.auth.signUpFinish({ ...(await prove(invited)), ...details() });
      expect(await db.sql`SELECT email FROM users WHERE id = ${session.userId}`).toEqual([{ email: invited }]);
    });

    it('closed registration mails no sign-up code to an address it would refuse, with the same answer as an invited one', async () => {
      const invited = newEmail();
      const listed = routerWith({ registrationOpen: false, registrationAllowlist: new Set([invited]) }).createCaller(anonContext);
      const shut = routerWith({ registrationOpen: false }).createCaller(anonContext);
      const unset = routerWith({ registrationOpen: undefined }).createCaller(anonContext);
      const before = sent.length;
      const stranger = newEmail();
      const answers = [
        await listed.auth.loginCodeRequest({ identifier: stranger }),
        await shut.auth.loginCodeRequest({ identifier: newEmail() }),
        await unset.auth.loginCodeRequest({ identifier: newEmail() }),
      ];
      for (const answer of answers) expect(answer).toEqual({ accepted: true, flowId: expect.any(String), resendAfterSeconds: 60 });
      expect(sent.length).toBe(before);
      // A resend after the interval mails the refused address nothing either.
      nowMs += 61_000;
      await expect(listed.auth.loginCodeResend({ flowId: answers[0]!.flowId })).resolves.toMatchObject({ accepted: true });
      expect(sent.length).toBe(before);
      // The invited address is mailed its code, and the same answer comes back.
      await expect(listed.auth.loginCodeRequest({ identifier: invited })).resolves.toEqual({
        accepted: true,
        flowId: expect.any(String),
        resendAfterSeconds: 60,
      });
      expect(sent.slice(before)).toEqual([expect.objectContaining({ email: invited, purpose: 'signup-code' })]);
    });

    it('keeps the date of birth only sealed, and none at all with the KYC document key unset', async () => {
      const kept = await signUp({ dateOfBirth: '1970-01-01' });
      const [row] = await db.sql<
        Array<{ ciphertext: Buffer; nonce: Buffer }>
      >`SELECT ciphertext, nonce FROM birth_dates WHERE user_id = ${kept.userId}`;
      expect(row!.ciphertext.toString('utf8')).not.toContain('1970');
      expect(openBirthDate(KEY, row!)).toBe('1970-01-01');
      expect(JSON.stringify(await db.sql`SELECT * FROM profiles`)).not.toContain('1970-01-01');

      auth.useSignUpPolicy({ ...POLICY, birthDateKey: null });
      const unkept = await signUp();
      expect(await db.sql`SELECT user_id FROM birth_dates WHERE user_id = ${unkept.userId}`).toEqual([]);
    });

    it('answers a known address exactly like a new one with the same rows, and its code signs in instead', async () => {
      const email = newEmail();
      const { userId } = await signUp({}, email);
      const before = await rows();
      const fresh = await anon().auth.loginCodeRequest({ identifier: newEmail() });
      const fresher = await rows();
      const known = await anon().auth.loginCodeRequest({ identifier: email });
      const after = await rows();
      expect({ ...known, flowId: 'x' }).toEqual({ ...fresh, flowId: 'x' });
      expect(fresher.flows - before.flows).toBe(after.flows - fresher.flows);
      expect(fresher.outbox - before.outbox).toBe(after.outbox - fresher.outbox);
      expect(sent.at(-1)).toMatchObject({ email, purpose: 'login-code' });
      await expect(anon().auth.loginWithCode({ flowId: known.flowId, code: sent.at(-1)!.code })).resolves.toMatchObject({ userId });
    });

    it('a frozen account, in any letter case, and an unknown handle are never a new address: nothing is mailed', async () => {
      const email = newEmail();
      const { userId } = await signUp({}, email);
      await db.sql`UPDATE users SET status = 'frozen' WHERE id = ${userId}`;
      sent.length = 0;
      for (const identifier of [email, email.toUpperCase(), 'no_such_handle'])
        await expect(anon().auth.loginCodeRequest({ identifier })).resolves.toMatchObject({ accepted: true });
      expect(sent).toEqual([]);
      expect(await count('users')).toBe(1);
    });

    it('locks after the wrong-code count with the time left, one guess at a time, and the right code is then refused', async () => {
      const { flowId } = await anon().auth.loginCodeRequest({ identifier: newEmail() });
      const code = sent[0]!.code;
      const guesses = Array.from({ length: 20 }, (_, i) => String((Number(code) + 1 + i) % 1_000_000).padStart(6, '0'));
      const answers = await Promise.all(guesses.map((c) => refusal(anon().auth.loginWithCode({ flowId, code: c }))));
      expect(answers.filter((a) => a.code === 'auth.code_invalid')).toHaveLength(CODES.maxAttempts - 1);
      expect(answers.filter((a) => a.code === 'auth.too_many_attempts')).toHaveLength(guesses.length - CODES.maxAttempts + 1);
      expect(await refusal(anon().auth.loginWithCode({ flowId, code }))).toMatchObject({
        trpc: 'TOO_MANY_REQUESTS',
        code: 'auth.too_many_attempts',
        retryAfterSeconds: 600,
      });
      expect(await count('users')).toBe(0);
    });

    it('resends only after the interval, the new code replaces the old one, and a code expires', async () => {
      const { flowId } = await anon().auth.loginCodeRequest({ identifier: newEmail() });
      expect(await refusal(anon().auth.loginCodeResend({ flowId }))).toMatchObject({ code: 'identity.resend_too_soon' });
      nowMs += 61_000;
      await anon().auth.loginCodeResend({ flowId });
      expect(sent[1]).toMatchObject({ purpose: 'signup-code' });
      expect((await refusal(anon().auth.loginWithCode({ flowId, code: sent[0]!.code }))).code).toBe('auth.code_invalid');
      await expect(anon().auth.loginWithCode({ flowId, code: sent[1]!.code })).resolves.toMatchObject({ next: 'about_you' });

      const late = await anon().auth.loginCodeRequest({ identifier: newEmail() });
      nowMs += 601_000;
      expect((await refusal(anon().auth.loginWithCode({ flowId: late.flowId, code: sent.at(-1)!.code }))).code).toBe('auth.code_expired');
    });

    it('never renews a code past one day from the start', async () => {
      auth.useLoginCodePolicy({ ...CODES, requestMax: 1_000, sourceRequestMax: 1_000 });
      const { flowId } = await anon().auth.loginCodeRequest({ identifier: newEmail() });
      for (let i = 0; i < 170; i++) {
        nowMs += 9 * 60_000;
        const answer = await anon()
          .auth.loginCodeResend({ flowId })
          .catch(() => 'refused');
        if (answer === 'refused') break;
      }
      const [flow] = await db.sql<Array<{ expires_at: Date }>>`SELECT expires_at FROM auth_flows WHERE id = ${flowId}`;
      expect(new Date(flow!.expires_at).getTime()).toBe(T0 + 86_400_000);
      expect((await refusal(anon().auth.loginWithCode({ flowId, code: sent.at(-1)!.code }))).code).toBe('auth.code_expired');
    });

    it('caps codes per new address and says when to try again', async () => {
      const identifier = newEmail();
      for (let i = 0; i < CODES.requestMax; i++) await anon().auth.loginCodeRequest({ identifier });
      expect(await refusal(anon().auth.loginCodeRequest({ identifier }))).toMatchObject({
        code: 'auth.too_many_attempts',
        retryAfterSeconds: 3600,
      });
    });

    it('refuses an under-age date, a blocked country or nationality, a weak password and no name; nothing is made and the ticket stays good', async () => {
      const proved = await prove();
      const before = await rows();
      const cases: Array<[Record<string, unknown>, string]> = [
        [{ dateOfBirth: '2008-10-23' }, 'identity.underage'],
        [{ dateOfBirth: '2008-02-30' }, 'identity.date_of_birth_invalid'],
        [{ country: 'AQ' }, 'identity.region_blocked'],
        [{ country: 'KP' }, 'identity.region_blocked'],
        [{ country: 'DE', nationality: 'KP' }, 'identity.region_blocked'],
        [{ country: 'ZZ' }, 'identity.country_invalid'],
        [{ country: 'CA', subdivision: 'CA-ON' }, 'identity.region_blocked'],
        [{ usPerson: true }, 'identity.us_person_blocked'],
        [{ usPerson: undefined }, 'identity.us_person_unanswered'],
        [{ password: 'short' }, 'auth.password_policy'],
        [{ legalName: '12345' }, 'kyc.legal_name_invalid'],
      ];
      for (const [over, code] of cases)
        expect((await refusal(anon().auth.signUpFinish({ ...proved, ...details(over) }))).code, JSON.stringify(over)).toBe(code);
      expect(await rows()).toEqual(before);
      await expect(anon().auth.signUpFinish({ ...proved, ...details() })).resolves.toMatchObject({ userId: expect.any(String) });
    });

    it('refuses the same way while an owner number, the mail transport or the screening list is blank', async () => {
      const proved = await prove();
      auth.useSignUpPolicy({ ...POLICY, minAgeYears: undefined });
      expect((await refusal(anon().auth.signUpFinish({ ...proved, ...details() }))).code).toBe('identity.age_rule_unset');
      auth.useLoginCodePolicy({ ...CODES, resendSeconds: undefined });
      expect((await refusal(anon().auth.loginCodeRequest({ identifier: newEmail() }))).code).toBe('auth.codes_unwired');
      auth.useLoginCodePolicy(CODES);
      auth.usePasswordResetMail(undefined);
      expect((await refusal(anon().auth.loginCodeRequest({ identifier: newEmail() }))).code).toBe('vendor.email');
      // Production posture: no list and the fail-closed switch not turned off.
      const regions = process.env.INTAFACED_SANCTIONS_REGIONS;
      delete process.env.INTAFACED_SANCTIONS_REGIONS;
      delete process.env.INTAFACED_SCREENING_FAIL_CLOSED;
      try {
        auth.usePasswordResetMail({ send: async () => undefined });
        auth.useSignUpPolicy(POLICY);
        expect((await refusal(anon().auth.signUpFinish({ ...proved, ...details() }))).code).toBe('identity.screening_unset');
      } finally {
        process.env.INTAFACED_SANCTIONS_REGIONS = regions;
        process.env.INTAFACED_SCREENING_FAIL_CLOSED = 'off';
      }
      expect(await count('users')).toBe(0);
    });

    it('keeps a business choice on the profile and answers it', async () => {
      const session = await signUp({ accountType: 'business' });
      expect(session.accountType).toBe('business');
      expect(await db.sql`SELECT account_type FROM profiles WHERE user_id = ${session.userId}`).toEqual([{ account_type: 'business' }]);
    });

    it('closes the code-less register door unless the stack is a dev or test stack', async () => {
      const input = { handle: unique(), email: newEmail(), password: PASSWORD };
      expect(await refusal(anon().auth.register(input))).toMatchObject({ trpc: 'FORBIDDEN', code: 'identity.register_replaced' });
      expect(await count('users')).toBe(0);
      const testStack = routerWith({ directRegister: true });
      await expect(testStack.createCaller(anonContext).auth.register(input)).resolves.toMatchObject({ userId: expect.any(String) });
    });

    it("a handle of the person's own that is taken is said out loud: handles are public", async () => {
      const handle = unique();
      await signUp({ handle });
      expect((await refusal(signUp({ handle: handle.toUpperCase() }))).code).toBe('auth.handle_taken');
    });
  });
}
