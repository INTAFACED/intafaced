import { randomBytes } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { privateKeyToAccount, generatePrivateKey } from 'viem/accounts';
import type { Context } from '@intafaced/contracts';
import { retryAfterSecondsOf } from '@intafaced/contracts/trpc';
import { postgresAvailable, rewriteSchemaSql, type TestDb } from '@intafaced/db';
import { MemoryEventBus } from '@intafaced/events';
import { createTestDb } from '../fixture-truncate.testkit.js';
import { RankService } from '../rank/rank-service.js';
import { createSigninMethodsRouter } from '../signin-methods-router.js';
import { SocialSignin } from '../social/social-signin.js';
import { AuthService } from './auth-service.js';
import { SecurityStepUpError, type SecurityStepUp } from './security-step-up.js';
import { listSigninMethods, startWalletChallenge, WALLET_CHALLENGE_TTL_MS } from './signin-methods.js';
import { unenrollPasskey } from './unenroll-passkey.js';

/**
 * Link and unlink sign-in methods (I-account-lifecycle-07, J-identity-04 #7): a wallet proved by its signature, a phone
 * refused while texted codes have no provider, the last way in kept. Every key and number here is a TEST fixture.
 */

const URL = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const PASSWORD = 'correct horse battery staple';
const tokenConfig = {
  secret: 'an-identity-test-signing-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
  refreshTtlSeconds: 2_592_000,
};
const ORIGIN = 'http://localhost:3000';
const webauthnConfig = { rpID: 'localhost', rpName: 'INTAFACED', origin: ORIGIN };
const walletConfig = { origins: [ORIGIN] };

const here = dirname(fileURLToPath(import.meta.url));
const migrations = readdirSync(join(here, '..', '..', 'drizzle'))
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(here, '..', '..', 'drizzle', f), 'utf8'));

const available = await postgresAvailable(URL);

if (!available) {
  describe.skip('sign-in methods (Postgres unavailable)', () => {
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

  /** The stand-in step-up: no approval asks for one; each approval answers once and must bind the method. */
  const stepUps: Array<{ scope: string; fields: Record<string, string> }> = [];
  const stepUp = {
    async require(_principal: unknown, scope: string, fields: Record<string, string>, approvalId?: string | null) {
      if (!approvalId) throw new SecurityStepUpError('identity.step_up_required');
      stepUps.push({ scope, fields });
    },
  } as SecurityStepUp;
  const social = new SocialSignin(db.sql, { providers: new Map(), flowTtlSeconds: undefined });
  const methodsRouter = createSigninMethodsRouter(db.sql, stepUp, { wallet: walletConfig, social });
  const callerFor = (userId: string) =>
    methodsRouter.createCaller({
      principal: { userId, sid: 'sid-1', scopes: ['identity:read', 'identity:write'], mfa: false },
      service: null,
      region: 'DE',
      requestId: 'req-methods',
    } as Context);
  const codeOf = async (p: Promise<unknown>) =>
    (
      (await p.then(
        () => null,
        (e: unknown) => e,
      )) as { cause?: { code?: string } } | null
    )?.cause?.code;

  let counter = 0;
  async function person() {
    const handle = `sm${process.pid}x${++counter}`;
    const email = `${handle}@example.com`;
    const session = await auth.register({ handle, email, password: PASSWORD });
    await db.sql`UPDATE users SET email_verified_at = now() WHERE id = ${session.userId}`;
    return { userId: session.userId, handle, email, api: callerFor(session.userId) };
  }

  /** Link a TEST wallet: challenge, signature, then the change with an approval. */
  async function linkWallet(who: Awaited<ReturnType<typeof person>>, key = generatePrivateKey()) {
    const wallet = privateKeyToAccount(key);
    const challenge = await who.api.walletLinkChallenge({ address: wallet.address, chainId: 1 });
    const signature = await wallet.signMessage({ message: challenge.message });
    const method = `wallet_siwe:${wallet.address.toLowerCase()}`;
    const answer = { flowId: challenge.flowId, message: challenge.message, signature };
    expect(await codeOf(who.api.linkSigninMethod({ method, clientRequestId: 'r-1', wallet: answer }))).toBe('identity.step_up_required');
    const methods = await who.api.linkSigninMethod({ method, clientRequestId: 'r-1', stepUpApprovalId: 'ok-1', wallet: answer });
    return { wallet, key, method, methods };
  }

  beforeEach(async () => {
    stepUps.length = 0;
    await db.truncateAll();
    await rank.seedTiers();
  });
  afterAll(async () => {
    await db.drop();
  });

  describe('the ways an account signs in', () => {
    it('lists the password and the mailed code of a new account, and nothing else', async () => {
      const who = await person();
      expect(await who.api.signinMethods()).toEqual({
        password: true,
        emailCode: { on: true, address: who.email, proved: true },
        passkeys: 0,
        wallets: [],
        providers: [],
        phone: null,
      });
    });

    it('links a wallet by its signature after the step-up, which binds the wallet', async () => {
      const who = await person();
      const { wallet, method, methods } = await linkWallet(who);
      expect(methods.wallets.map((w) => w.address)).toEqual([wallet.address.toLowerCase()]);
      expect(stepUps).toEqual([{ scope: 'identity.step_up.link_method', fields: { method, clientRequestId: 'r-1' } }]);
    });

    it('refuses a signature from another key before the step-up, and spends the challenge', async () => {
      const who = await person();
      const wallet = privateKeyToAccount(generatePrivateKey());
      const impostor = privateKeyToAccount(generatePrivateKey());
      const challenge = await who.api.walletLinkChallenge({ address: wallet.address, chainId: 1 });
      const wrong = {
        flowId: challenge.flowId,
        message: challenge.message,
        signature: await impostor.signMessage({ message: challenge.message }),
      };
      const method = `wallet_siwe:${wallet.address.toLowerCase()}`;
      expect(await codeOf(who.api.linkSigninMethod({ method, clientRequestId: 'r-1', stepUpApprovalId: 'ok', wallet: wrong }))).toBe(
        'identity.wallet_signature_invalid',
      );
      expect(stepUps).toEqual([]);
      // The right signature on the same challenge no longer answers: each challenge takes one signature.
      const right = { ...wrong, signature: await wallet.signMessage({ message: challenge.message }) };
      expect(await codeOf(who.api.linkSigninMethod({ method, clientRequestId: 'r-1', stepUpApprovalId: 'ok', wallet: right }))).toBe(
        'identity.wallet_challenge_invalid',
      );
      expect((await listSigninMethods(db.sql, who.userId)).wallets).toEqual([]);
    });

    it('refuses a contract wallet signature, another account challenge, an edited message and a late answer', async () => {
      const who = await person();
      const other = await person();
      const wallet = privateKeyToAccount(generatePrivateKey());
      const method = `wallet_siwe:${wallet.address.toLowerCase()}`;
      const fresh = async (api = who.api) => {
        const c = await api.walletLinkChallenge({ address: wallet.address, chainId: 1 });
        return { flowId: c.flowId, message: c.message, signature: await wallet.signMessage({ message: c.message }) };
      };
      const wrapped = await fresh();
      expect(
        await codeOf(
          who.api.linkSigninMethod({ method, clientRequestId: 'r', wallet: { ...wrapped, signature: `${wrapped.signature}00` } }),
        ),
      ).toBe('identity.wallet_kind_unsupported');
      const theirs = await fresh(other.api);
      expect(await codeOf(who.api.linkSigninMethod({ method, clientRequestId: 'r', wallet: theirs }))).toBe(
        'identity.wallet_challenge_invalid',
      );
      const edited = await fresh();
      const message = edited.message.replace('localhost:3000', 'evil.example');
      const signed = { ...edited, message, signature: await wallet.signMessage({ message }) };
      expect(await codeOf(who.api.linkSigninMethod({ method, clientRequestId: 'r', wallet: signed }))).toBe(
        'identity.wallet_challenge_invalid',
      );
      const late = await startWalletChallenge(
        db.sql,
        { origins: [ORIGIN], now: () => new Date(Date.now() - WALLET_CHALLENGE_TTL_MS - 1_000) },
        { purpose: 'link', address: wallet.address, chainId: 1, userId: who.userId },
      );
      const lateAnswer = { flowId: late.flowId, message: late.message, signature: await wallet.signMessage({ message: late.message }) };
      expect(await codeOf(who.api.linkSigninMethod({ method, clientRequestId: 'r', wallet: lateAnswer }))).toBe(
        'identity.wallet_challenge_invalid',
      );
      // The approval names one wallet: an answer from a different one is refused.
      const right = await fresh();
      expect(
        await codeOf(who.api.linkSigninMethod({ method: `wallet_siwe:0x${'1'.repeat(40)}`, clientRequestId: 'r', wallet: right })),
      ).toBe('identity.wallet_challenge_invalid');
      expect(stepUps).toEqual([]);
    });

    it('refuses a wallet that already signs in to another account, and a second link by the same one changes nothing', async () => {
      const first = await person();
      const second = await person();
      const { key, method } = await linkWallet(first);
      await expect(linkWallet(first, key)).resolves.toMatchObject({ methods: { wallets: [{ address: method.slice(12) }] } });
      const wallet = privateKeyToAccount(key);
      const c = await second.api.walletLinkChallenge({ address: wallet.address, chainId: 1 });
      const answer = { flowId: c.flowId, message: c.message, signature: await wallet.signMessage({ message: c.message }) };
      expect(await codeOf(second.api.linkSigninMethod({ method, clientRequestId: 'r', stepUpApprovalId: 'ok', wallet: answer }))).toBe(
        'identity.method_taken',
      );
    });

    it('refuses a phone number: texted codes need the outside provider, and nothing is stored', async () => {
      const who = await person();
      expect(await codeOf(who.api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: '+447700900123' }))).toBe(
        'vendor.sms',
      );
      expect(await codeOf(who.api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: '07700' }))).toBeUndefined();
      expect(stepUps).toEqual([]);
      expect(await who.api.signinMethods()).toMatchObject({ wallets: [], providers: [] });
    });

    describe('a phone number to sign in with, texted through the LOCAL-TEST transport', () => {
      const texts: Array<{ phone: string; code: string }> = [];
      const sms = { send: async (m: { phone: string; code: string }) => void texts.push({ phone: m.phone, code: m.code }) };
      let clock = new Date('2026-11-12T10:00:00Z');
      const phoneRouter = createSigninMethodsRouter(db.sql, stepUp, { wallet: walletConfig, social, phone: { sms, now: () => clock } });
      const phoneCaller = (userId: string) =>
        phoneRouter.createCaller({
          principal: { userId, sid: 'sid-1', scopes: ['identity:read', 'identity:write'], mfa: false },
          service: null,
          region: 'DE',
          requestId: 'req-phone',
        } as Context);
      const later = (ms: number) => (clock = new Date(clock.getTime() + ms));
      const PHONE = '+447700900123';
      beforeEach(() => {
        texts.length = 0;
        clock = new Date();
      });

      it('texts a code, links the number only after the code and the step-up, and signs in with it and the password', async () => {
        const who = await person();
        const api = phoneCaller(who.userId);
        expect(await api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE })).toMatchObject({ phone: null });
        expect(texts).toHaveLength(1);
        expect(texts[0]!.phone).toBe(PHONE);
        expect(texts[0]!.code).toMatch(/^\d{6}$/);
        const code = texts[0]!.code;
        // A right code alone asks for the step-up and links nothing.
        expect(await codeOf(api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE, code }))).toBe(
          'identity.step_up_required',
        );
        expect((await api.signinMethods()).phone).toBeNull();
        const linked = await api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE, code, stepUpApprovalId: 'ok' });
        expect(linked.phone).toBe(PHONE);
        expect(stepUps).toEqual([{ scope: 'identity.step_up.link_method', fields: { method: 'sms_code', clientRequestId: 'r' } }]);
        // The code is spent: the same one again is refused.
        expect(
          await codeOf(api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE, code, stepUpApprovalId: 'ok' })),
        ).toBe('identity.method_already_linked');
        // The number names the account at sign-in, typed with spaces too; a wrong password and an unknown number read the same.
        const session = await auth.login({ identifier: '+44 7700 900123', password: PASSWORD });
        expect(session.userId).toBe(who.userId);
        const refusal = async (identifier: string, password: string) =>
          ((await auth.login({ identifier, password }).catch((e: unknown) => e)) as { code?: string }).code;
        expect(await refusal(PHONE, `${PASSWORD}-wrong`)).toBe('auth.invalid_credentials');
        expect(await refusal('+447700900999', PASSWORD)).toBe('auth.invalid_credentials');
        // It is a name, not a way in: it never counts toward the last way in, and removing it leaves the password.
        const removed = await api.unlinkSigninMethod({ method: 'sms_code', clientRequestId: 'u', stepUpApprovalId: 'ok' });
        expect(removed).toMatchObject({ phone: null, password: true });
        expect(await refusal(PHONE, PASSWORD)).toBe('auth.invalid_credentials');
      });

      it('locks a code after five wrong ones, refuses a code for another number, and voids an older code', async () => {
        const who = await person();
        const api = phoneCaller(who.userId);
        await api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE });
        const right = texts[0]!.code;
        const wrong = right === '000000' ? '111111' : '000000';
        expect(await codeOf(api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: '+447700900124', code: right }))).toBe(
          'identity.phone_code_invalid',
        );
        for (let i = 0; i < 4; i++) {
          expect(await codeOf(api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE, code: wrong }))).toBe(
            'identity.phone_code_invalid',
          );
        }
        expect(await codeOf(api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE, code: wrong }))).toBe(
          'identity.phone_code_locked',
        );
        expect(
          await codeOf(
            api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE, code: right, stepUpApprovalId: 'ok' }),
          ),
        ).toBe('identity.phone_code_invalid');
        // A new code too soon is refused with the seconds left; after the wait a new one is texted and the old one no
        // longer works.
        later(12_000);
        const early = (await api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE }).catch((e: unknown) => e)) as {
          cause?: unknown;
        };
        expect(early.cause).toMatchObject({ code: 'identity.phone_code_too_soon' });
        expect(retryAfterSecondsOf(early.cause)).toBe(18);
        later(19_000);
        await api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE });
        later(31_000);
        await api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE });
        const [, older, newest] = texts.map((t) => t.code);
        if (older !== newest) {
          expect(
            await codeOf(
              api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE, code: older!, stepUpApprovalId: 'ok' }),
            ),
          ).toBe('identity.phone_code_invalid');
        }
        expect(
          (await api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE, code: newest!, stepUpApprovalId: 'ok' }))
            .phone,
        ).toBe(PHONE);
        expect(stepUps).toHaveLength(1);
      });

      it('past five codes in an hour, says how long until the oldest leaves the hour', async () => {
        const who = await person();
        const api = phoneCaller(who.userId);
        for (let i = 0; i < 5; i++) {
          await api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE });
          later(31_000);
        }
        const held = (await api.linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE }).catch((e: unknown) => e)) as {
          cause?: unknown;
        };
        expect(held.cause).toMatchObject({ code: 'identity.phone_code_too_soon' });
        // The oldest was texted 5 × 31 s ago, so the hour frees a code 3600 − 155 s from now.
        expect(retryAfterSecondsOf(held.cause)).toBe(3600 - 155);
        expect(texts).toHaveLength(5);
      });

      it('refuses a number another account signs in with, and a frozen account', async () => {
        const first = await person();
        const second = await person();
        await phoneCaller(first.userId).linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE });
        await phoneCaller(first.userId).linkSigninMethod({
          method: 'sms_code',
          clientRequestId: 'r',
          phone: PHONE,
          code: texts[0]!.code,
          stepUpApprovalId: 'ok',
        });
        expect(await codeOf(phoneCaller(second.userId).linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: PHONE }))).toBe(
          'identity.method_taken',
        );
        expect(texts).toHaveLength(1);
        await db.sql`UPDATE users SET status = 'frozen' WHERE id = ${second.userId}`;
        expect(
          await codeOf(phoneCaller(second.userId).linkSigninMethod({ method: 'sms_code', clientRequestId: 'r', phone: '+447700900125' })),
        ).toBe('auth.account_frozen');
        expect(texts).toHaveLength(1);
      });
    });

    it('answers a provider link with the switched-off provider', async () => {
      const who = await person();
      expect(await codeOf(who.api.linkProviderStart({ provider: 'social' }))).toBe('idp.social');
    });

    it('links a provider account only after the step-up, from a state this account started, and removes it again', async () => {
      const providers = new SocialSignin(db.sql, {
        providers: new Map([
          [
            'fake',
            {
              status: 'ready' as const,
              port: {
                authorizationUrl: ({ state }: { state: string }) => `https://provider.test/authorize?state=${state}`,
                exchange: async ({ code }: { code: string }) => ({ subject: code }),
              },
            },
          ],
        ]),
        flowTtlSeconds: 600,
      });
      const linking = createSigninMethodsRouter(db.sql, stepUp, { wallet: walletConfig, social: providers });
      const as = (userId: string) =>
        linking.createCaller({
          principal: { userId, sid: 'sid-1', scopes: ['identity:read', 'identity:write'], mfa: false },
          service: null,
          region: 'DE',
          requestId: 'req-social',
        } as Context);
      const who = await person();
      const other = await person();
      const started = await as(who.userId).linkProviderStart({ provider: 'fake' });
      const state = new globalThis.URL(started.authorizationUrl).searchParams.get('state')!;
      const back = { provider: 'fake', state, code: 'subject-1', clientRequestId: 'p-1' };
      // No confirmation yet: refused, and the state stays usable.
      expect(await codeOf(as(who.userId).linkProviderComplete(back))).toBe('identity.step_up_required');
      // Another account cannot finish this account's link.
      const restarted = await as(who.userId).linkProviderStart({ provider: 'fake' });
      const another = new globalThis.URL(restarted.authorizationUrl).searchParams.get('state')!;
      expect(await codeOf(as(other.userId).linkProviderComplete({ ...back, state: another, stepUpApprovalId: 'ok' }))).toBe(
        'identity.social_flow_invalid',
      );
      stepUps.length = 0;
      const linked = await as(who.userId).linkProviderComplete({ ...back, stepUpApprovalId: 'ok' });
      expect(linked.providers).toEqual(['fake']);
      expect(stepUps).toEqual([{ scope: 'identity.step_up.link_method', fields: { method: 'social:fake', clientRequestId: 'p-1' } }]);
      const after = await as(who.userId).unlinkSigninMethod({ method: 'social:fake', clientRequestId: 'p-2', stepUpApprovalId: 'ok' });
      expect(after.providers).toEqual([]);
    });

    it('refuses the mailed code for an address that was never proved', async () => {
      const who = await person();
      await db.sql`UPDATE users SET email_verified_at = NULL, email_code_signin = false WHERE id = ${who.userId}`;
      expect(await codeOf(who.api.linkSigninMethod({ method: 'email_code', clientRequestId: 'r', stepUpApprovalId: 'ok' }))).toBe(
        'identity.method_unverified',
      );
    });
  });

  describe('removing a way in', () => {
    it('does not count a mailed code to an address never proved, so the password stays the last way in', async () => {
      const who = await person();
      await db.sql`UPDATE users SET email_verified_at = NULL WHERE id = ${who.userId}`;
      expect(await who.api.signinMethods()).toMatchObject({ password: true, emailCode: { on: true, proved: false } });
      expect(await codeOf(who.api.unlinkSigninMethod({ method: 'password', clientRequestId: 'u-p', stepUpApprovalId: 'ok' }))).toBe(
        'identity.last_signin_method',
      );
    });

    it('removes the mailed code and the password, then refuses the last way in before any step-up', async () => {
      const who = await person();
      const { method } = await linkWallet(who);
      stepUps.length = 0;
      await who.api.unlinkSigninMethod({ method: 'email_code', clientRequestId: 'u-1', stepUpApprovalId: 'ok-2' });
      const after = await who.api.unlinkSigninMethod({ method: 'password', clientRequestId: 'u-2', stepUpApprovalId: 'ok-3' });
      expect(after).toMatchObject({ password: false, emailCode: { on: false } });
      expect(await codeOf(who.api.unlinkSigninMethod({ method, clientRequestId: 'u-3', stepUpApprovalId: 'ok-4' }))).toBe(
        'identity.last_signin_method',
      );
      expect(stepUps.map((s) => s.fields.method)).toEqual(['email_code', 'password']);
      // The old password no longer signs in, and no mailed code is sent.
      await expect(auth.login({ identifier: who.email, password: PASSWORD })).rejects.toMatchObject({ code: 'auth.invalid_credentials' });
    });

    it('keeps the last passkey when nothing else remains, by either remover', async () => {
      const who = await person();
      await db.sql`
        UPDATE users SET password_set = false, email_code_signin = false,
          webauthn_creds = ${db.sql.json([{ credentialId: 'Y3JlZC1h', publicKey: 'AQID', counter: 0 }])}
        WHERE id = ${who.userId}`;
      await expect(unenrollPasskey(db.sql, who.userId, 'Y3JlZC1h')).rejects.toMatchObject({ code: 'identity.last_signin_method' });
      await expect(
        auth.removeWebauthnCredential(who.userId, { delegated: false, privileged: false, mfa: true, stepUpVerified: true }, 'Y3JlZC1h'),
      ).rejects.toMatchObject({ code: 'identity.last_signin_method' });
      await linkWallet(who);
      await expect(unenrollPasskey(db.sql, who.userId, 'Y3JlZC1h')).resolves.toMatchObject({ remaining: 0 });
    });

    it('sets a password again on an account that stopped using one, under the password policy', async () => {
      const who = await person();
      await who.api.unlinkSigninMethod({ method: 'password', clientRequestId: 'u', stepUpApprovalId: 'ok' });
      expect(await codeOf(who.api.linkSigninMethod({ method: 'password', clientRequestId: 'p', password: 'short' }))).toBe(
        'auth.password_policy',
      );
      const next = 'a different long enough passphrase';
      await who.api.linkSigninMethod({ method: 'password', clientRequestId: 'p', stepUpApprovalId: 'ok-p', password: next });
      await expect(auth.login({ identifier: who.email, password: next })).resolves.toMatchObject({ userId: who.userId });
      expect(await codeOf(who.api.linkSigninMethod({ method: 'password', clientRequestId: 'p2', password: next }))).toBe(
        'identity.method_already_linked',
      );
      // Removing the password and setting one again are each a password change for the inbox; refusals queue nothing.
      expect(await db.sql`SELECT change FROM security_factor_events WHERE user_id = ${who.userId} ORDER BY created_at`).toEqual([
        { change: 'password_changed' },
        { change: 'password_changed' },
      ]);
    });
  });

  describe('signing in with a wallet', () => {
    it('signs in the account that linked the wallet, and refuses an unlinked one the same way as a wrong password', async () => {
      const who = await person();
      const { wallet } = await linkWallet(who);
      const c = await auth.walletSigninChallenge({ address: wallet.address, chainId: 1 });
      const session = await auth.loginWithWallet({
        flowId: c.flowId,
        message: c.message,
        signature: await wallet.signMessage({ message: c.message }),
      });
      expect(session.userId).toBe(who.userId);
      // Spent: the same answer does not sign in twice.
      await expect(
        auth.loginWithWallet({ flowId: c.flowId, message: c.message, signature: await wallet.signMessage({ message: c.message }) }),
      ).rejects.toMatchObject({ code: 'identity.wallet_challenge_invalid' });

      const stranger = privateKeyToAccount(generatePrivateKey());
      const s = await auth.walletSigninChallenge({ address: stranger.address, chainId: 1 });
      await expect(
        auth.loginWithWallet({ flowId: s.flowId, message: s.message, signature: await stranger.signMessage({ message: s.message }) }),
      ).rejects.toMatchObject({ code: 'auth.invalid_credentials' });
    });

    it('still asks for the second step after the wallet', async () => {
      const who = await person();
      const { wallet } = await linkWallet(who);
      await db.sql`UPDATE users SET totp_secret = 'sealed-test-secret' WHERE id = ${who.userId}`;
      const c = await auth.walletSigninChallenge({ address: wallet.address, chainId: 1 });
      await expect(
        auth.loginWithWallet({ flowId: c.flowId, message: c.message, signature: await wallet.signMessage({ message: c.message }) }),
      ).rejects.toMatchObject({ code: 'auth.mfa_required' });
    });
  });
}
