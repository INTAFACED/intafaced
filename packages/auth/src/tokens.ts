import { createHash, createSecretKey, type KeyObject } from 'node:crypto';
import { SignJWT, jwtVerify, errors as joseErrors, type JWTPayload } from 'jose';
import { z } from 'zod';
import { type Scope } from './scopes.js';
import { STAFF_AREA_VERBS, STAFF_ENVS, isStaffAreaVerb, type StaffAreaVerb } from './staff-permissions.js';

const staffPermissionsClaimSchema = z
  .array(z.custom<StaffAreaVerb>((value) => isStaffAreaVerb(value), { message: 'not a staff <area>:<verb>' }))
  .max(STAFF_AREA_VERBS.length)
  .refine((list) => new Set(list).size === list.length, 'a staff permission is listed twice');

export const accessClaimsSchema = z.object({
  sub: z.string().guid(),
  scopes: z.array(z.string()),
  sub_account: z.string().guid().optional(),
  kid: z.string().optional(),
  key_env: z.enum(['live', 'sandbox']).optional(),
  tier: z.enum(['none', 'basic', 'full', 'institutional']).default('none'),
  trd: z.boolean().optional(),
  mfa: z.boolean().default(false),
  sid: z.string().guid(),
  fam: z.string().guid().optional(),
  dev: z.string().guid().optional(),
  stp: z.array(z.string()).optional(),
  staffPermissions: staffPermissionsClaimSchema.optional(),
  staffEnv: z.enum(STAFF_ENVS).optional(),
});

export type AccessClaims = z.infer<typeof accessClaimsSchema>;

export interface TokenConfig {
  secret: string;
  issuer: string;
  audience: string;
  accessTtlSeconds: number;
  keyId?: string;
  verifyOnly?: readonly { keyId: string; secret: string }[];
}

export interface Principal extends AccessClaims {
  readonly userId: string;
  readonly expiresAt: Date;
}

export type AuthErrorCode =
  | 'token.expired'
  | 'token.invalid'
  | 'token.malformed'
  | 'scope.denied'
  | 'scope.interactive_only'
  | 'tier.insufficient'
  | 'ownership.denied'
  | 'mfa.required';

export class AuthError extends Error {
  constructor(
    message: string,
    readonly code: AuthErrorCode,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

const SECRET_KEY_CACHE_MAX = 32;
const secretKeyCache = new Map<string, KeyObject>();

function key(secret: string): KeyObject {
  if (secret.length < 32) throw new AuthError('Signing secret must be at least 32 characters', 'token.invalid');
  const cached = secretKeyCache.get(secret);
  if (cached) return cached;
  const created = createSecretKey(Buffer.from(secret, 'utf8'));
  if (secretKeyCache.size >= SECRET_KEY_CACHE_MAX) {
    const oldest = secretKeyCache.keys().next().value;
    if (oldest !== undefined) secretKeyCache.delete(oldest);
  }
  secretKeyCache.set(secret, created);
  return created;
}

function candidateKeys(token: string, config: TokenConfig): KeyObject[] {
  const ring = [{ keyId: config.keyId, secret: config.secret }, ...(config.verifyOnly ?? [])];
  let kid: unknown;
  try {
    kid = (JSON.parse(Buffer.from(token.split('.')[0] ?? '', 'base64url').toString()) as { kid?: unknown }).kid;
  } catch {
    throw new AuthError('Access token could not be verified', 'token.invalid');
  }
  if (kid === undefined) return ring.map((k) => key(k.secret));
  return ring.filter((k) => k.keyId === kid).map((k) => key(k.secret));
}

export interface IssueAccessInput {
  userId: string;
  sessionId: string;
  scopes: readonly Scope[] | readonly string[];
  tier?: AccessClaims['tier'];
  tradingCleared?: boolean;
  mfa?: boolean;
  subAccountId?: string;
  apiKeyId?: string;
  keyEnv?: 'live' | 'sandbox';
  stepUpScopes?: readonly string[];
  familyId?: string | null;
  trustedDeviceId?: string | null;
  staffPermissions?: readonly string[];
  staffEnv?: string;
}

const SESSION_CLAIM_ID = z.string().guid();

const inlineSchema1 = z.enum(STAFF_ENVS);

export async function issueAccessToken(input: IssueAccessInput, config: TokenConfig): Promise<{ token: string; expiresAt: Date }> {
  for (const [name, value] of [
    ['familyId', input.familyId],
    ['trustedDeviceId', input.trustedDeviceId],
  ] as const) {
    if (value === undefined || value === null) continue;
    if (!SESSION_CLAIM_ID.safeParse(value).success) throw new AuthError(`${name} must be a UUID`, 'token.invalid');
    if (input.apiKeyId) throw new AuthError(`${name} is a sign-in claim and never goes on an API-key token`, 'token.invalid');
  }
  const staffPermissions = input.staffPermissions ?? [];
  if (staffPermissions.length > 0) {
    if (input.apiKeyId || input.subAccountId) {
      throw new AuthError(
        'staffPermissions is an interactive staff claim and never goes on an API-key or sub-account token',
        'token.invalid',
      );
    }
    if (!staffPermissionsClaimSchema.safeParse(staffPermissions).success) {
      throw new AuthError('staffPermissions must be distinct <area>:<verb> entries', 'token.invalid');
    }
    if (!inlineSchema1.safeParse(input.staffEnv).success) {
      throw new AuthError('staffPermissions needs the staffEnv it was resolved for', 'token.invalid');
    }
  }
  const now = Math.floor(Date.now() / 1000);
  const exp = now + config.accessTtlSeconds;

  const token = await new SignJWT({
    scopes: [...input.scopes],
    tier: input.tier ?? 'none',
    ...(input.tradingCleared ? { trd: true } : {}),
    mfa: input.mfa ?? false,
    sid: input.sessionId,
    ...(input.familyId ? { fam: input.familyId } : {}),
    ...(input.trustedDeviceId ? { dev: input.trustedDeviceId } : {}),
    ...(input.subAccountId ? { sub_account: input.subAccountId } : {}),
    ...(input.apiKeyId ? { kid: input.apiKeyId } : {}),
    ...(input.keyEnv ? { key_env: input.keyEnv } : {}),
    ...(input.stepUpScopes && input.stepUpScopes.length > 0 ? { stp: [...input.stepUpScopes] } : {}),
    ...(staffPermissions.length > 0 ? { staffPermissions: [...staffPermissions], staffEnv: input.staffEnv } : {}),
  } satisfies JWTPayload)
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT', ...(config.keyId ? { kid: config.keyId } : {}) })
    .setSubject(input.userId)
    .setIssuer(config.issuer)
    .setAudience(config.audience)
    .setIssuedAt(now)
    .setExpirationTime(exp)
    .setJti(crypto.randomUUID())
    .sign(key(config.secret));

  return { token, expiresAt: new Date(exp * 1000) };
}

export async function verifyAccessToken(token: string, config: TokenConfig): Promise<Principal> {
  let payload: JWTPayload;
  try {
    const options = {
      issuer: config.issuer,
      audience: config.audience,
      algorithms: ['HS256'] as string[],
      requiredClaims: ['exp'],
    };
    let verified: JWTPayload | undefined;
    let failure: unknown = new AuthError('Access token key is not accepted', 'token.invalid');
    for (const candidate of candidateKeys(token, config)) {
      try {
        verified = (await jwtVerify(token, candidate, options)).payload;
        break;
      } catch (err) {
        if (err instanceof joseErrors.JWTExpired || err instanceof joseErrors.JWTClaimValidationFailed) throw err;
        failure = err;
      }
    }
    if (!verified) throw failure;
    payload = verified;
  } catch (err) {
    if (err instanceof joseErrors.JWTExpired) throw new AuthError('Access token expired', 'token.expired');
    if (err instanceof joseErrors.JWTClaimValidationFailed) throw new AuthError('Token claims rejected', 'token.invalid');
    throw new AuthError('Access token could not be verified', 'token.invalid');
  }

  const claims = accessClaimsSchema.safeParse(payload);
  if (!claims.success) throw new AuthError('Access token payload is malformed', 'token.malformed');
  const staff = claims.data.staffPermissions !== undefined;
  if (
    staff !== (claims.data.staffEnv !== undefined) ||
    (staff && (claims.data.kid !== undefined || claims.data.sub_account !== undefined))
  ) {
    throw new AuthError('Access token payload is malformed', 'token.malformed');
  }

  return {
    ...claims.data,
    userId: claims.data.sub,
    expiresAt: new Date(payload.exp! * 1000),
  };
}

export function generateRefreshToken(): { token: string; hash: string } {
  const bytes = new Uint8Array(48);
  crypto.getRandomValues(bytes);
  const token = base64url(bytes);
  return { token, hash: hashRefreshToken(token) };
}

export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64url');
}
