import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type { Reservation } from './attempt-lockout.js';

function scrypt(password: string, salt: Buffer, keylen: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCallback(password, salt, keylen, options, (err, derived) => (err ? reject(err) : resolve(derived)));
  });
}

export type Algorithm = 'argon2id' | 'scrypt';

interface Argon2Module {
  hash(password: string, options?: Record<string, unknown>): Promise<string>;
  verify(hash: string, password: string, options?: Record<string, unknown>): Promise<boolean>;
}

let argon2: Argon2Module | null = null;
let argon2Probed = false;

async function loadArgon2(): Promise<Argon2Module | null> {
  if (argon2Probed) return argon2;
  argon2Probed = true;
  try {
    argon2 = (await import('@node-rs/argon2')) as unknown as Argon2Module;
  } catch {
    argon2 = null;
  }
  return argon2;
}

export async function argon2Available(): Promise<boolean> {
  return (await loadArgon2()) !== null;
}

export async function assertArgon2Available(): Promise<void> {
  if (!(await argon2Available())) {
    throw new Error(
      'argon2id is unavailable and APP_ENV=prod. Install @node-rs/argon2 for this platform; ' +
        'the scrypt fallback is a development convenience, not a production configuration (§9).',
    );
  }
}

const ARGON2_PARAMS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

const SCRYPT_PARAMS = { N: 2 ** 15, r: 8, p: 1, keylen: 64, maxmem: 96 * 1024 * 1024 } as const;

async function hashSecretValue(value: string): Promise<string> {
  const argon = await loadArgon2();
  if (argon) return argon.hash(value, ARGON2_PARAMS);

  const salt = randomBytes(16);
  const derived = await scrypt(value, salt, SCRYPT_PARAMS.keylen, SCRYPT_PARAMS);
  return `$scrypt$N=${SCRYPT_PARAMS.N},r=${SCRYPT_PARAMS.r},p=${SCRYPT_PARAMS.p}$${salt.toString('base64')}$${derived.toString('base64')}`;
}

export async function hashPassword(password: string): Promise<string> {
  assertPasswordShape(password);
  return hashSecretValue(password);
}

export async function hashRecoveryCode(code: string): Promise<string> {
  const trimmed = typeof code === 'string' ? code.trim() : '';
  if (!trimmed) throw new Error('Recovery code cannot be empty');
  return hashSecretValue(trimmed);
}

function isLegacyRecoveryCodeHash(storedHash: string): boolean {
  return /^[a-f0-9]{64}$/i.test(storedHash);
}

export async function verifyRecoveryCodeHash(storedHash: string, candidate: string): Promise<boolean> {
  const trimmed = typeof candidate === 'string' ? candidate.trim() : '';
  if (!trimmed) return false;
  if (storedHash.startsWith('$argon2') || storedHash.startsWith('$scrypt$')) {
    return verifyPassword(storedHash, trimmed);
  }
  if (isLegacyRecoveryCodeHash(storedHash)) {
    const expected = Buffer.from(storedHash.toLowerCase(), 'utf8');
    const actual = Buffer.from(hashToken(trimmed), 'utf8');
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  }
  return false;
}

export async function indexOfVerifiedRecoveryCode(
  _mfa: Reservation<'mfa'>,
  storedHashes: readonly string[],
  candidate: string,
): Promise<number> {
  const trimmed = typeof candidate === 'string' ? candidate.trim() : '';
  if (!trimmed || storedHashes.length === 0) return -1;
  const results = await Promise.all(storedHashes.map((stored) => verifyRecoveryCodeHash(stored, trimmed)));
  return results.indexOf(true);
}

export async function verifyPassword(storedHash: string, password: string): Promise<boolean> {
  if (storedHash.startsWith('$argon2')) {
    const argon = await loadArgon2();
    if (!argon) throw new Error('Stored hash is argon2id but argon2 is unavailable — cannot verify');
    try {
      return await argon.verify(storedHash, password, ARGON2_PARAMS);
    } catch {
      return false;
    }
  }

  if (storedHash.startsWith('$scrypt$')) {
    const parts = storedHash.split('$');
    const params = parts[2] ?? '';
    const salt = Buffer.from(parts[3] ?? '', 'base64');
    const expected = Buffer.from(parts[4] ?? '', 'base64');
    if (expected.length === 0) return false;

    const N = Number(/N=(\d+)/.exec(params)?.[1] ?? SCRYPT_PARAMS.N);
    const r = Number(/r=(\d+)/.exec(params)?.[1] ?? SCRYPT_PARAMS.r);
    const p = Number(/p=(\d+)/.exec(params)?.[1] ?? SCRYPT_PARAMS.p);

    try {
      const derived = await scrypt(password, salt, expected.length, { N, r, p, maxmem: SCRYPT_PARAMS.maxmem });
      return derived.length === expected.length && timingSafeEqual(derived, expected);
    } catch {
      return false;
    }
  }

  return false;
}

let dummyHash: Promise<string> | null = null;

export function dummyPasswordHash(): Promise<string> {
  dummyHash ??= hashPassword(`unused-${randomBytes(24).toString('hex')}`);
  return dummyHash;
}

export async function needsRehash(storedHash: string): Promise<boolean> {
  return storedHash.startsWith('$scrypt$') && (await argon2Available());
}

export function algorithmOf(storedHash: string): Algorithm | 'unknown' {
  if (storedHash.startsWith('$argon2id')) return 'argon2id';
  if (storedHash.startsWith('$scrypt$')) return 'scrypt';
  return 'unknown';
}

export class WeakPasswordError extends Error {
  constructor(
    reason: string,
    readonly code: 'auth.password_policy' | 'auth.password_breached' = 'auth.password_policy',
  ) {
    super(reason);
    this.name = 'WeakPasswordError';
  }
}

export function assertPasswordShape(password: string): void {
  if (typeof password !== 'string') throw new WeakPasswordError('Password must be a string');
  if (password.length < 12) throw new WeakPasswordError('Password must be at least 12 characters');
  if (Buffer.byteLength(password, 'utf8') > 72) throw new WeakPasswordError('Password must be at most 72 bytes');
  if (/^(.)\1+$/.test(password)) throw new WeakPasswordError('Password cannot be a single repeated character');
}

export function assertPasswordNotIdentity(password: string, identity: { handle?: string | null; email?: string | null }): void {
  const candidate = password.trim().toLowerCase();
  const email = identity.email?.trim().toLowerCase() ?? '';
  const local = email.includes('@') ? email.slice(0, email.lastIndexOf('@')) : '';
  const handle = identity.handle?.trim().toLowerCase() ?? '';
  for (const name of [handle, email, local]) {
    if (name !== '' && candidate === name) throw new WeakPasswordError('Password cannot be your handle or email address');
  }
}

let breachedPasswords: ReadonlySet<string> | null = null;

export function useBreachedPasswords(list: ReadonlySet<string> | null): void {
  breachedPasswords = list;
}

export function breachedPasswordScreening(): 'on' | 'unset' {
  return breachedPasswords === null ? 'unset' : 'on';
}

export function parseBreachedPasswords(text: string): ReadonlySet<string> {
  const out = new Set<string>();
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const m = /^([0-9A-Fa-f]{40})(?::\d+)?$/.exec(line);
    if (!m) throw new Error(`breached-password list line ${i + 1} is not a SHA-1 digest`);
    out.add(m[1]!.toUpperCase());
  }
  return out;
}

export function assertPasswordNotBreached(password: string): void {
  if (breachedPasswords === null) return;
  const digest = createHash('sha1').update(password, 'utf8').digest('hex').toUpperCase();
  if (breachedPasswords.has(digest)) {
    throw new WeakPasswordError('That password is known from a data breach', 'auth.password_breached');
  }
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function generateToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

export function generateApiKey(mode: 'live' | 'sandbox' = 'live'): { key: string; hash: string; prefix: string } {
  const head = mode === 'sandbox' ? 'ifc_test_' : 'ifc_';
  const key = `${head}${generateToken(24)}`;
  return { key, hash: hashToken(key), prefix: key.slice(0, 12) };
}
