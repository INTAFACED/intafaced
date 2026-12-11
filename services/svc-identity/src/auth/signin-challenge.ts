import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Sql } from 'postgres';
import type { SignInChallenge, SignInChallengeProof } from '@intafaced/contracts';
import { signInChallengeMet, signInChallengeText } from '@intafaced/contracts/identity-signin-challenge';
import { ATTEMPT_POLICY } from './attempt-lockout.js';

export type SignInChallengePolicy = {
  readonly afterFailures: number | null;
  readonly bits: number | null;
  readonly ttlSeconds: number | null;
  readonly key: string | null;
};

export type SignInChallengeCode =
  | 'auth.challenge_required'
  | 'auth.challenge_invalid'
  | 'auth.challenge_expired'
  | 'auth.challenge_used'
  | 'identity.challenge_unconfigured';

export type SignInAdmission = { readonly settle: (wrongPassword: boolean) => Promise<void> };
const NO_RESERVATION: SignInAdmission = { settle: async () => undefined };

export class SignInChallengeError extends Error {
  constructor(readonly code: SignInChallengeCode) {
    super(code);
    this.name = 'SignInChallengeError';
  }
}

const VERSION = 'v1';
const MIN_KEY_LENGTH = 32;

function whole(raw: string | undefined, name: string, min: number, max: number): number | null {
  const value = raw?.trim();
  if (!value) return null;
  const n = /^\d+$/.test(value) ? Number(value) : NaN;
  if (!(n >= min && n <= max)) throw new Error(`${name} must be a whole number from ${min} to ${max}`);
  return n;
}

export function parseSignInChallengePolicy(env: {
  readonly IDENTITY_SIGNIN_CHALLENGE_AFTER_FAILURES?: string | undefined;
  readonly IDENTITY_SIGNIN_CHALLENGE_BITS?: string | undefined;
  readonly IDENTITY_SIGNIN_CHALLENGE_TTL_SECONDS?: string | undefined;
  readonly IDENTITY_SIGNIN_CHALLENGE_KEY?: string | undefined;
}): SignInChallengePolicy {
  const key = env.IDENTITY_SIGNIN_CHALLENGE_KEY?.trim() || null;
  if (key !== null && key.length < MIN_KEY_LENGTH) {
    throw new Error(`IDENTITY_SIGNIN_CHALLENGE_KEY must be at least ${MIN_KEY_LENGTH} characters`);
  }
  return {
    afterFailures: whole(env.IDENTITY_SIGNIN_CHALLENGE_AFTER_FAILURES, 'IDENTITY_SIGNIN_CHALLENGE_AFTER_FAILURES', 1, 1_000_000),
    bits: whole(env.IDENTITY_SIGNIN_CHALLENGE_BITS, 'IDENTITY_SIGNIN_CHALLENGE_BITS', 1, 24),
    ttlSeconds: whole(env.IDENTITY_SIGNIN_CHALLENGE_TTL_SECONDS, 'IDENTITY_SIGNIN_CHALLENGE_TTL_SECONDS', 10, 3600),
    key,
  };
}

export class SignInChallengeService {
  constructor(
    private readonly sql: Sql,
    readonly policy: SignInChallengePolicy,
    private readonly now: () => Date = () => new Date(),
  ) {}

  unset(): string[] {
    return [
      ...(this.policy.afterFailures === null ? ['IDENTITY_SIGNIN_CHALLENGE_AFTER_FAILURES'] : []),
      ...(this.policy.bits === null ? ['IDENTITY_SIGNIN_CHALLENGE_BITS'] : []),
      ...(this.policy.ttlSeconds === null ? ['IDENTITY_SIGNIN_CHALLENGE_TTL_SECONDS'] : []),
      ...(this.policy.key === null ? ['IDENTITY_SIGNIN_CHALLENGE_KEY'] : []),
    ];
  }

  issue(): SignInChallenge {
    const { bits, ttlSeconds, key } = this.policy;
    if (bits === null || ttlSeconds === null || key === null) throw new SignInChallengeError('identity.challenge_unconfigured');
    const expiresAt = this.now().getTime() + ttlSeconds * 1000;
    const body = `${VERSION}.${expiresAt}.${bits}.${randomBytes(16).toString('base64url')}`;
    return { token: `${body}.${this.sign(key, body)}`, bits, expiresAt: new Date(expiresAt).toISOString() };
  }

  async admit(address: string | undefined, proof: SignInChallengeProof | undefined): Promise<SignInAdmission> {
    const n = this.policy.afterFailures;
    const hash = this.addressHash(address);
    if (n === null || hash === null) {
      await this.spend(proof);
      return NO_RESERVATION;
    }
    const now = this.now();
    const windowStart = new Date(now.getTime() - ATTEMPT_POLICY.password.windowSeconds * 1000);
    const [row] = await this.sql<Array<{ failures: number }>>`
      INSERT INTO signin_address_failures (address_hash, window_started_at, failures)
      VALUES (${hash}, ${now}, 1)
      ON CONFLICT (address_hash) DO UPDATE SET
        failures = CASE WHEN signin_address_failures.window_started_at < ${windowStart} THEN 1
                        ELSE signin_address_failures.failures + 1 END,
        window_started_at = CASE WHEN signin_address_failures.window_started_at < ${windowStart} THEN ${now}
                                 ELSE signin_address_failures.window_started_at END
      RETURNING failures
    `;
    const admission: SignInAdmission = {
      settle: async (wrongPassword: boolean) => {
        if (!wrongPassword) await this.refund(hash);
      },
    };
    if ((row?.failures ?? 1) > n) {
      try {
        await this.spend(proof);
      } catch (err) {
        await admission.settle(false);
        throw err;
      }
    }
    return admission;
  }

  private async spend(proof: SignInChallengeProof | undefined): Promise<void> {
    const { bits, ttlSeconds, key } = this.policy;
    if (bits === null || ttlSeconds === null || key === null) throw new SignInChallengeError('identity.challenge_unconfigured');
    if (!proof) throw new SignInChallengeError('auth.challenge_required');
    const parts = proof.token.split('.');
    if (parts.length !== 5 || parts[0] !== VERSION) throw new SignInChallengeError('auth.challenge_invalid');
    const [, expiresRaw, bitsRaw, , mac] = parts as [string, string, string, string, string];
    const body = parts.slice(0, 4).join('.');
    const expected = Buffer.from(this.sign(key, body));
    const given = Buffer.from(mac);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new SignInChallengeError('auth.challenge_invalid');
    if (Number(bitsRaw) < bits) throw new SignInChallengeError('auth.challenge_invalid');
    const expiresAt = Number(expiresRaw);
    if (!(expiresAt > this.now().getTime())) throw new SignInChallengeError('auth.challenge_expired');
    const digest = createHash('sha256').update(signInChallengeText(proof.token, proof.nonce)).digest();
    if (!signInChallengeMet(digest, Number(bitsRaw))) throw new SignInChallengeError('auth.challenge_invalid');
    const tokenHash = createHash('sha256').update(proof.token).digest('hex');
    const spent = await this.sql<Array<{ token_hash: string }>>`
      INSERT INTO signin_challenges_used (token_hash, used_at, expires_at)
      VALUES (${tokenHash}, ${this.now()}, ${new Date(expiresAt)})
      ON CONFLICT (token_hash) DO NOTHING
      RETURNING token_hash
    `;
    if (spent.length === 0) throw new SignInChallengeError('auth.challenge_used');
    await this.sql`
      DELETE FROM signin_challenges_used
       WHERE token_hash IN (SELECT token_hash FROM signin_challenges_used WHERE expires_at < ${this.now()} LIMIT 100)
    `;
  }

  private async refund(hash: string): Promise<void> {
    const lowered = await this.sql`
      UPDATE signin_address_failures SET failures = failures - 1 WHERE address_hash = ${hash} AND failures > 1
    `;
    if (lowered.count === 0) await this.sql`DELETE FROM signin_address_failures WHERE address_hash = ${hash} AND failures <= 1`;
  }

  private addressHash(address: string | undefined): string | null {
    const key = this.policy.key;
    if (key === null) return null;
    return createHmac('sha256', key)
      .update(`address:${address ?? 'unknown'}`)
      .digest('hex');
  }

  private sign(key: string, body: string): string {
    return createHmac('sha256', key).update(`signin-challenge:${body}`).digest('base64url');
  }
}
