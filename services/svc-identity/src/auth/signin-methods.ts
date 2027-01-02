import { randomInt } from 'node:crypto';
import { transaction, type Queryable } from '@intafaced/db';
import type { Sql, TransactionSql } from 'postgres';
import type { Hex } from 'viem';
import { getAddress, recoverMessageAddress } from 'viem/utils';
import { createSiweMessage, generateSiweNonce, parseSiweMessage } from 'viem/siwe';
import {
  assertPasswordNotBreached,
  assertPasswordNotIdentity,
  assertPasswordShape,
  generateToken,
  hashPassword,
  hashToken,
  WeakPasswordError,
} from './passwords.js';
import { recordFactorChange } from './factor-changed-notice.js';
import { assertNotSecurityLocked } from './security-lock.js';
import { recordPasswordChange } from './password-changed-notice.js';
import type { SmsTransport } from './local-sms.js';

export const WALLET_CHALLENGE_TTL_MS = 5 * 60 * 1000;
export const VENDOR_SMS = 'vendor.sms' as const;

export type SigninMethodCode =
  | 'identity.last_signin_method'
  | 'identity.method_taken'
  | 'identity.method_unverified'
  | 'identity.method_not_linked'
  | 'identity.method_already_linked'
  | 'identity.method_invalid'
  | 'identity.wallet_kind_unsupported'
  | 'identity.wallet_signature_invalid'
  | 'identity.wallet_challenge_invalid'
  | 'identity.phone_code_invalid'
  | 'identity.phone_code_locked'
  | 'identity.phone_code_too_soon'
  | 'auth.password_policy'
  | 'auth.password_breached'
  | 'auth.account_frozen'
  | 'auth.not_found'
  | typeof VENDOR_SMS;

export class SigninMethodError extends Error {
  constructor(
    readonly code: SigninMethodCode,
    message: string = code,
    readonly details?: { readonly retryAfterSeconds: number },
  ) {
    super(message);
    this.name = 'SigninMethodError';
  }
}

export type SigninMethod = 'password' | 'email_code' | 'sms_code' | `wallet_siwe:0x${string}` | `social:${string}`;
const METHOD = /^(password|email_code|sms_code|wallet_siwe:0x[0-9a-f]{40}|social:[a-z0-9-]{1,32})$/;

export function parseSigninMethod(raw: string): SigninMethod {
  if (!METHOD.test(raw)) throw new SigninMethodError('identity.method_invalid');
  return raw as SigninMethod;
}

export function walletAddress(raw: string): `0x${string}` {
  const address = raw.trim().toLowerCase();
  if (!/^0x[0-9a-f]{40}$/.test(address)) throw new SigninMethodError('identity.method_invalid');
  return address as `0x${string}`;
}

export type SigninMethods = {
  password: boolean;
  emailCode: { on: boolean; address: string | null; proved: boolean };
  passkeys: number;
  wallets: Array<{ address: string; linkedAt: string }>;
  providers: string[];
  phone: string | null;
};

/** Its owner hears of a new or a lost way in by mail, in the app and in the account's log, in the same step as the change. */
export async function recordWayIn(
  tx: Sql | TransactionSql,
  userId: string,
  change: 'signin_method_added' | 'signin_method_removed',
  now: Date,
): Promise<void> {
  await recordFactorChange(tx, { userId, change, signIns: { endNone: 'owner_changed_ways_in' }, now });
}

type UserRow = {
  status: string;
  password_set: boolean;
  email: string | null;
  email_verified_at: Date | null;
  email_code_signin: boolean;
  handle: string;
  passkeys: number;
};

async function readUser(sql: Queryable, userId: string, lock: boolean): Promise<UserRow> {
  const rows = lock
    ? await sql<UserRow[]>`
        SELECT status, password_set, email, email_verified_at, email_code_signin, handle,
               jsonb_array_length(webauthn_creds)::int AS passkeys
        FROM users WHERE id = ${userId} FOR UPDATE`
    : await sql<UserRow[]>`
        SELECT status, password_set, email, email_verified_at, email_code_signin, handle,
               jsonb_array_length(webauthn_creds)::int AS passkeys
        FROM users WHERE id = ${userId}`;
  const user = rows[0];
  if (!user) throw new SigninMethodError('auth.not_found');
  return user;
}

async function methodsOf(sql: Queryable, userId: string, user: UserRow): Promise<SigninMethods> {
  const wallets = await sql<Array<{ address: string; created_at: Date }>>`
    SELECT address, created_at FROM wallet_identities WHERE user_id = ${userId} ORDER BY created_at, address`;
  const providers = await sql<Array<{ provider: string }>>`
    SELECT provider FROM social_identities WHERE user_id = ${userId} ORDER BY provider`;
  const [phone] = await sql<Array<{ phone: string }>>`SELECT phone FROM signin_phones WHERE user_id = ${userId}`;
  return {
    password: user.password_set,
    emailCode: { on: user.email_code_signin && user.email !== null, address: user.email, proved: user.email_verified_at !== null },
    passkeys: user.passkeys,
    wallets: wallets.map((w) => ({ address: w.address, linkedAt: w.created_at.toISOString() })),
    providers: providers.map((p) => p.provider),
    phone: phone?.phone ?? null,
  };
}

function signinMethodCount(methods: SigninMethods): number {
  const emailCode = methods.emailCode.on && methods.emailCode.proved;
  return (methods.password ? 1 : 0) + (emailCode ? 1 : 0) + methods.passkeys + methods.wallets.length + methods.providers.length;
}

export async function listSigninMethods(sql: Sql, userId: string): Promise<SigninMethods> {
  return methodsOf(sql, userId, await readUser(sql, userId, false));
}

export function assertLeavesAWayIn(methods: SigninMethods, removing: number = 1): void {
  if (signinMethodCount(methods) - removing < 1) {
    throw new SigninMethodError('identity.last_signin_method', 'Add another way to sign in first');
  }
}

export async function lockedSigninMethods(tx: Queryable, userId: string): Promise<SigninMethods> {
  return methodsOf(tx, userId, await readUser(tx, userId, true));
}

function holds(methods: SigninMethods, method: SigninMethod): boolean {
  if (method === 'password') return methods.password;
  if (method === 'email_code') return methods.emailCode.on;
  if (method === 'sms_code') return methods.phone !== null;
  if (method.startsWith('social:')) return methods.providers.includes(method.slice('social:'.length));
  const address = method.slice('wallet_siwe:'.length);
  return methods.wallets.some((w) => w.address === address);
}

function counted(methods: SigninMethods, method: SigninMethod): number {
  if (method === 'sms_code') return 0;
  return method === 'email_code' && !methods.emailCode.proved ? 0 : 1;
}

export async function checkUnlink(sql: Sql, userId: string, method: SigninMethod): Promise<void> {
  const user = await readUser(sql, userId, false);
  if (user.status !== 'active') throw new SigninMethodError('auth.account_frozen', `Account is ${user.status}`);
  await assertNotSecurityLocked(sql, userId);
  const methods = await methodsOf(sql, userId, user);
  if (!holds(methods, method)) throw new SigninMethodError('identity.method_not_linked');
  assertLeavesAWayIn(methods, counted(methods, method));
}

export async function unlinkSigninMethod(sql: Sql, userId: string, method: SigninMethod): Promise<SigninMethods> {
  const unusable = method === 'password' ? await hashPassword(generateToken(32)) : null;
  return transaction(sql, async (tx) => {
    const user = await readUser(tx, userId, true);
    if (user.status !== 'active') throw new SigninMethodError('auth.account_frozen', `Account is ${user.status}`);
    await assertNotSecurityLocked(tx, userId);
    const methods = await methodsOf(tx, userId, user);
    if (!holds(methods, method)) throw new SigninMethodError('identity.method_not_linked');
    assertLeavesAWayIn(methods, counted(methods, method));
    if (method === 'password') {
      await tx`UPDATE users SET password_hash = ${unusable!}, password_set = false, updated_at = now() WHERE id = ${userId}`;
      await recordPasswordChange(tx, { userId, signIns: { endNone: 'owner_changed_ways_in' }, now: new Date() });
    } else if (method === 'email_code') {
      await tx`UPDATE users SET email_code_signin = false, updated_at = now() WHERE id = ${userId}`;
      await tx`
        UPDATE auth_flows SET status = 'consumed', consumed_at = now()
        WHERE user_id = ${userId} AND kind = 'login_code' AND consumed_at IS NULL`;
    } else if (method === 'sms_code') {
      await tx`DELETE FROM signin_phones WHERE user_id = ${userId}`;
      await tx`
        UPDATE auth_flows SET status = 'consumed', consumed_at = now()
        WHERE user_id = ${userId} AND kind = 'phone_link' AND consumed_at IS NULL`;
    } else if (method.startsWith('social:')) {
      await tx`DELETE FROM social_identities WHERE user_id = ${userId} AND provider = ${method.slice('social:'.length)}`;
    } else {
      await tx`DELETE FROM wallet_identities WHERE user_id = ${userId} AND address = ${method.slice('wallet_siwe:'.length)}`;
    }
    if (method !== 'password') await recordWayIn(tx, userId, 'signin_method_removed', new Date());
    return methodsOf(tx, userId, await readUser(tx, userId, false));
  });
}

export async function checkLinkPassword(sql: Sql, userId: string, password: string): Promise<void> {
  const user = await readUser(sql, userId, false);
  if (user.status !== 'active') throw new SigninMethodError('auth.account_frozen', `Account is ${user.status}`);
  await assertNotSecurityLocked(sql, userId);
  if (user.password_set) throw new SigninMethodError('identity.method_already_linked');
  try {
    assertPasswordShape(password);
    assertPasswordNotIdentity(password, user);
    assertPasswordNotBreached(password);
  } catch (err) {
    if (err instanceof WeakPasswordError) throw new SigninMethodError(err.code, err.message);
    throw err;
  }
}

export async function linkPassword(sql: Sql, userId: string, password: string): Promise<SigninMethods> {
  await checkLinkPassword(sql, userId, password);
  const hash = await hashPassword(password);
  return transaction(sql, async (tx) => {
    const user = await readUser(tx, userId, true);
    if (user.status !== 'active') throw new SigninMethodError('auth.account_frozen', `Account is ${user.status}`);
    await assertNotSecurityLocked(tx, userId);
    if (user.password_set) throw new SigninMethodError('identity.method_already_linked');
    await tx`UPDATE users SET password_hash = ${hash}, password_set = true, updated_at = now() WHERE id = ${userId}`;
    await recordPasswordChange(tx, { userId, signIns: { endNone: 'owner_changed_ways_in' }, now: new Date() });
    return methodsOf(tx, userId, await readUser(tx, userId, false));
  });
}

export async function checkLinkEmailCode(sql: Sql, userId: string): Promise<void> {
  const user = await readUser(sql, userId, false);
  if (user.status !== 'active') throw new SigninMethodError('auth.account_frozen', `Account is ${user.status}`);
  await assertNotSecurityLocked(sql, userId);
  if (user.email === null || user.email_verified_at === null) throw new SigninMethodError('identity.method_unverified');
  if (user.email_code_signin) throw new SigninMethodError('identity.method_already_linked');
}

export async function linkEmailCode(sql: Sql, userId: string): Promise<SigninMethods> {
  return transaction(sql, async (tx) => {
    const user = await readUser(tx, userId, true);
    if (user.status !== 'active') throw new SigninMethodError('auth.account_frozen', `Account is ${user.status}`);
    await assertNotSecurityLocked(tx, userId);
    if (user.email === null || user.email_verified_at === null) throw new SigninMethodError('identity.method_unverified');
    if (!user.email_code_signin) {
      await tx`UPDATE users SET email_code_signin = true, updated_at = now() WHERE id = ${userId}`;
      await recordWayIn(tx, userId, 'signin_method_added', new Date());
    }
    return methodsOf(tx, userId, await readUser(tx, userId, false));
  });
}

const PHONE_CODE_TTL_MS = 10 * 60 * 1000;
const PHONE_CODE_MAX_ATTEMPTS = 5;
const PHONE_CODE_RESEND_MS = 30 * 1000;
const PHONE_CODE_HOURLY = 5;

export type PhoneConfig = { readonly sms: SmsTransport | undefined; readonly now?: () => Date };

async function checkPhoneFree(sql: Sql, userId: string, phone: string): Promise<SigninMethods> {
  const user = await readUser(sql, userId, false);
  if (user.status !== 'active') throw new SigninMethodError('auth.account_frozen', `Account is ${user.status}`);
  await assertNotSecurityLocked(sql, userId);
  const methods = await methodsOf(sql, userId, user);
  if (methods.phone === phone) throw new SigninMethodError('identity.method_already_linked');
  const [taken] = await sql`SELECT 1 FROM signin_phones WHERE phone = ${phone} AND user_id <> ${userId}`;
  if (taken) throw new SigninMethodError('identity.method_taken');
  return methods;
}

export async function sendPhoneLinkCode(sql: Sql, config: PhoneConfig, userId: string, phone: string): Promise<SigninMethods> {
  if (!config.sms) throw new SigninMethodError('vendor.sms', 'Texted codes need an outside SMS provider, which is not connected');
  const methods = await checkPhoneFree(sql, userId, phone);
  const now = config.now?.() ?? new Date();
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const expiresAt = new Date(now.getTime() + PHONE_CODE_TTL_MS);
  await transaction(sql, async (tx) => {
    await readUser(tx, userId, true);
    const [recent] = await tx<Array<{ n: number; last: Date | null; oldest: Date | null }>>`
      SELECT count(*)::int AS n, max(created_at) AS last, min(created_at) AS oldest FROM auth_flows
      WHERE user_id = ${userId} AND kind = 'phone_link' AND created_at > ${new Date(now.getTime() - 3_600_000)}`;
    const free = Math.max(
      recent?.last ? recent.last.getTime() + PHONE_CODE_RESEND_MS : 0,
      recent && recent.n >= PHONE_CODE_HOURLY && recent.oldest ? recent.oldest.getTime() + 3_600_000 : 0,
    );
    if (free > now.getTime()) {
      throw new SigninMethodError('identity.phone_code_too_soon', 'Wait a little before asking for another code', {
        retryAfterSeconds: Math.max(1, Math.ceil((free - now.getTime()) / 1000)),
      });
    }
    await tx`
      UPDATE auth_flows SET status = 'consumed', consumed_at = ${now}
      WHERE user_id = ${userId} AND kind = 'phone_link' AND consumed_at IS NULL`;
    await tx`
      INSERT INTO auth_flows (kind, subject_hash, user_id, code_hash, status, expires_at, created_at)
      VALUES ('phone_link', ${hashToken(phone)}, ${userId}, ${hashToken(code)}, 'code_sent', ${expiresAt}, ${now})`;
  });
  await config.sms.send({ phone, code, expiresAt, purpose: 'phone-signin-link' });
  return methods;
}

type PhoneFlow = { id: string; subject_hash: string; code_hash: string; attempts: number; expires_at: Date };

export async function checkLinkPhone(sql: Sql, config: PhoneConfig, userId: string, phone: string, code: string): Promise<void> {
  await checkPhoneFree(sql, userId, phone);
  const refusal = await transaction(sql, async (tx) => answerPhone(tx, config, userId, phone, code));
  if (refusal) throw refusal;
}

async function answerPhone(
  tx: Queryable,
  config: PhoneConfig,
  userId: string,
  phone: string,
  code: string,
): Promise<SigninMethodError | null> {
  const now = config.now?.() ?? new Date();
  const [flow] = await tx<PhoneFlow[]>`
    SELECT id, subject_hash, code_hash, attempts, expires_at FROM auth_flows
    WHERE user_id = ${userId} AND kind = 'phone_link' AND status = 'code_sent' AND consumed_at IS NULL
    ORDER BY created_at DESC LIMIT 1
    FOR UPDATE`;
  if (!flow || flow.expires_at <= now || flow.subject_hash !== hashToken(phone))
    return new SigninMethodError('identity.phone_code_invalid');
  if (/^\d{6}$/.test(code) && hashToken(code) === flow.code_hash) return null;
  const attempts = flow.attempts + 1;
  if (attempts >= PHONE_CODE_MAX_ATTEMPTS) {
    await tx`UPDATE auth_flows SET attempts = ${attempts}, status = 'locked', consumed_at = ${now} WHERE id = ${flow.id}`;
    return new SigninMethodError('identity.phone_code_locked', 'Too many wrong codes: ask for a new one');
  }
  await tx`UPDATE auth_flows SET attempts = ${attempts} WHERE id = ${flow.id}`;
  return new SigninMethodError('identity.phone_code_invalid');
}

export async function linkPhone(sql: Sql, config: PhoneConfig, userId: string, phone: string, code: string): Promise<SigninMethods> {
  const now = config.now?.() ?? new Date();
  const outcome = await transaction(sql, async (tx) => {
    const user = await readUser(tx, userId, true);
    if (user.status !== 'active') throw new SigninMethodError('auth.account_frozen', `Account is ${user.status}`);
    await assertNotSecurityLocked(tx, userId);
    const refusal = await answerPhone(tx, config, userId, phone, code);
    if (refusal) return refusal;
    const [taken] = await tx`SELECT 1 FROM signin_phones WHERE phone = ${phone} AND user_id <> ${userId}`;
    if (taken) return new SigninMethodError('identity.method_taken');
    await tx`
      UPDATE auth_flows SET status = 'consumed', consumed_at = ${now}
      WHERE user_id = ${userId} AND kind = 'phone_link' AND consumed_at IS NULL`;
    await tx`
      INSERT INTO signin_phones (user_id, phone, linked_at) VALUES (${userId}, ${phone}, ${now})
      ON CONFLICT (user_id) DO UPDATE SET phone = EXCLUDED.phone, linked_at = EXCLUDED.linked_at`;
    await tx`UPDATE users SET updated_at = now() WHERE id = ${userId}`;
    await recordWayIn(tx, userId, 'signin_method_added', now);
    return methodsOf(tx, userId, await readUser(tx, userId, false));
  });
  if (outcome instanceof SigninMethodError) throw outcome;
  return outcome;
}

export type WalletPurpose = 'link' | 'signin';
export type WalletConfig = {
  readonly origins: readonly string[];
  readonly now?: () => Date;
};

const flowKind = (purpose: WalletPurpose) => (purpose === 'link' ? 'wallet_link' : 'wallet_signin');

function originFor(config: WalletConfig, asked: string | undefined): URL {
  const listed = config.origins.map((o) => new URL(o));
  if (listed.length === 0) throw new SigninMethodError('identity.method_invalid', 'No origin is configured for wallet messages');
  return listed.find((o) => o.origin === asked) ?? listed[0]!;
}

export async function startWalletChallenge(
  sql: Sql,
  config: WalletConfig,
  input: { purpose: WalletPurpose; address: string; chainId: number; userId?: string; origin?: string },
): Promise<{ flowId: string; message: string; expiresAt: string }> {
  const address = walletAddress(input.address);
  const origin = originFor(config, input.origin);
  const now = config.now?.() ?? new Date();
  const expiresAt = new Date(now.getTime() + WALLET_CHALLENGE_TTL_MS);
  const nonce = generateSiweNonce();
  const message = createSiweMessage({
    domain: origin.host,
    address: getAddress(address),
    statement:
      input.purpose === 'link'
        ? 'Link this wallet to your account so you can sign in with it.'
        : 'Sign in to your account with this wallet.',
    uri: origin.origin,
    version: '1',
    chainId: input.chainId,
    nonce,
    issuedAt: now,
    expirationTime: expiresAt,
  });
  const [flow] = await sql<Array<{ id: string }>>`
    INSERT INTO auth_flows (kind, subject_hash, user_id, code_hash, status, expires_at)
    VALUES (${flowKind(input.purpose)}, ${hashToken(address)}, ${input.userId ?? null}, ${hashToken(nonce)}, 'code_sent', ${expiresAt})
    RETURNING id`;
  return { flowId: flow!.id, message, expiresAt: expiresAt.toISOString() };
}

type WalletAnswer = { flowId: string; message: string; signature: string };

async function spend(sql: Queryable, flowId: string, now: Date): Promise<void> {
  await sql`UPDATE auth_flows SET status = 'consumed', consumed_at = ${now} WHERE id = ${flowId} AND consumed_at IS NULL`;
}

type Answered = { ok: true; address: `0x${string}` } | { ok: false; error: SigninMethodError };

async function answerWallet(
  sql: Queryable,
  config: WalletConfig,
  purpose: WalletPurpose,
  answer: WalletAnswer,
  options: { userId?: string; spendOnPass: boolean },
): Promise<Answered> {
  const now = config.now?.() ?? new Date();
  const invalid = new SigninMethodError('identity.wallet_challenge_invalid');
  if (!/^[0-9a-f-]{36}$/.test(answer.flowId)) return { ok: false, error: invalid };
  const [flow] = await sql<Array<{ id: string; subject_hash: string; user_id: string | null; code_hash: string; expires_at: Date }>>`
    SELECT id, subject_hash, user_id, code_hash, expires_at FROM auth_flows
    WHERE id = ${answer.flowId} AND kind = ${flowKind(purpose)} AND status = 'code_sent' AND consumed_at IS NULL
    FOR UPDATE`;
  if (!flow || flow.expires_at <= now || (purpose === 'link' && flow.user_id !== options.userId)) return { ok: false, error: invalid };
  const refuse = async (error: SigninMethodError): Promise<Answered> => {
    await spend(sql, flow.id, now);
    return { ok: false, error };
  };
  let parsed: ReturnType<typeof parseSiweMessage>;
  try {
    parsed = parseSiweMessage(answer.message);
  } catch {
    return refuse(invalid);
  }
  const ours = config.origins.some((o) => parsed.domain === new URL(o).host && parsed.uri === new URL(o).origin);
  const address = parsed.address?.toLowerCase();
  if (!ours || !parsed.nonce || hashToken(parsed.nonce) !== flow.code_hash || !address || hashToken(address) !== flow.subject_hash) {
    return refuse(invalid);
  }
  // External: A plain signature is 65 bytes. Anything else (an ERC-1271 or ERC-6492 wrapped one) needs a chain call to check.
  if (!/^0x[0-9a-fA-F]{130}$/.test(answer.signature)) return refuse(new SigninMethodError('identity.wallet_kind_unsupported'));
  let signer: string;
  try {
    signer = (await recoverMessageAddress({ message: answer.message, signature: answer.signature as Hex })).toLowerCase();
  } catch {
    return refuse(new SigninMethodError('identity.wallet_signature_invalid'));
  }
  if (signer !== address) return refuse(new SigninMethodError('identity.wallet_signature_invalid'));
  if (options.spendOnPass) await spend(sql, flow.id, now);
  return { ok: true, address: address as `0x${string}` };
}

function answered(result: Answered): `0x${string}` {
  if (!result.ok) throw result.error;
  return result.address;
}

export async function checkLinkWallet(sql: Sql, config: WalletConfig, userId: string, answer: WalletAnswer): Promise<`0x${string}`> {
  const user = await readUser(sql, userId, false);
  if (user.status !== 'active') throw new SigninMethodError('auth.account_frozen', `Account is ${user.status}`);
  await assertNotSecurityLocked(sql, userId);
  const address = answered(await transaction(sql, (tx) => answerWallet(tx, config, 'link', answer, { userId, spendOnPass: false })));
  const [owner] = await sql<Array<{ user_id: string }>>`SELECT user_id FROM wallet_identities WHERE address = ${address}`;
  if (owner && owner.user_id !== userId) throw new SigninMethodError('identity.method_taken');
  return address;
}

export async function linkWallet(sql: Sql, config: WalletConfig, userId: string, answer: WalletAnswer): Promise<SigninMethods> {
  return transaction(sql, async (tx) => {
    const user = await readUser(tx, userId, true);
    if (user.status !== 'active') throw new SigninMethodError('auth.account_frozen', `Account is ${user.status}`);
    await assertNotSecurityLocked(tx, userId);
    const address = answered(await answerWallet(tx, config, 'link', answer, { userId, spendOnPass: true }));
    const inserted = await tx`
      INSERT INTO wallet_identities (address, user_id) VALUES (${address}, ${userId})
      ON CONFLICT (address) DO NOTHING RETURNING address`;
    if (inserted.length === 0) {
      const [owner] = await tx<Array<{ user_id: string }>>`SELECT user_id FROM wallet_identities WHERE address = ${address}`;
      if (owner?.user_id !== userId) throw new SigninMethodError('identity.method_taken');
    } else await recordWayIn(tx, userId, 'signin_method_added', config.now?.() ?? new Date());
    return methodsOf(tx, userId, await readUser(tx, userId, false));
  });
}

export async function walletSigninAccount(sql: Sql, config: WalletConfig, answer: WalletAnswer): Promise<string | null> {
  const address = answered(await transaction(sql, (tx) => answerWallet(tx, config, 'signin', answer, { spendOnPass: true })));
  const [owner] = await sql<Array<{ user_id: string }>>`SELECT user_id FROM wallet_identities WHERE address = ${address}`;
  return owner?.user_id ?? null;
}
