import { issueAccessToken, type Principal, type TokenConfig } from '@intafaced/auth';
import { streamTokenAudience, streamTokenSchema, type StreamTokenReply } from '@intafaced/contracts/stream-token';

const STREAM_TOKEN_TTL_MAX_SECONDS = 3600;

export type StreamTokenCode =
  | 'identity.stream_token_ttl_unset'
  | 'identity.stream_token_key_only'
  | 'identity.stream_token_unauthenticated'
  | 'identity.stream_token_principal_expired';

export class StreamTokenError extends Error {
  constructor(
    readonly code: StreamTokenCode,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'StreamTokenError';
  }
}

export function parseStreamTokenTtl(raw: string | undefined): number | null {
  if (raw === undefined || raw.trim() === '') return null;
  const trimmed = raw.trim();
  const seconds = /^\d{1,4}$/.test(trimmed) ? Number(trimmed) : Number.NaN;
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > STREAM_TOKEN_TTL_MAX_SECONDS) {
    throw new Error(`IDENTITY_STREAM_TOKEN_TTL_SECONDS must be whole seconds from 1 to ${STREAM_TOKEN_TTL_MAX_SECONDS}`);
  }
  return seconds;
}

export type StreamToken = StreamTokenReply;

export async function mintStreamToken(input: {
  principal: Principal | null;
  ttlSeconds: number | null;
  tokens: TokenConfig;
  now?: () => number;
}): Promise<StreamToken> {
  const { principal, ttlSeconds, tokens } = input;
  if (ttlSeconds === null) {
    throw new StreamTokenError('identity.stream_token_ttl_unset', 'Stream tokens are refused for now: their lifetime is not set.', 503);
  }
  if (!principal) {
    throw new StreamTokenError('identity.stream_token_unauthenticated', 'Send your API key to get a stream token.', 401);
  }
  if (!principal.kid) {
    throw new StreamTokenError('identity.stream_token_key_only', 'A stream token is cut from an API key. Send the key.', 403);
  }
  const nowMs = (input.now ?? Date.now)();
  const principalLeft = Math.floor((principal.expiresAt.getTime() - nowMs) / 1000);
  const seconds = Math.min(ttlSeconds, principalLeft);
  if (seconds < 1) {
    throw new StreamTokenError('identity.stream_token_principal_expired', 'The key exchange ended. Send the key again.', 401);
  }
  const { token, expiresAt } = await issueAccessToken(
    {
      userId: principal.userId,
      sessionId: principal.sid,
      scopes: principal.scopes,
      tier: principal.tier,
      tradingCleared: principal.trd === true,
      mfa: principal.mfa,
      apiKeyId: principal.kid,
      ...(principal.key_env ? { keyEnv: principal.key_env } : {}),
      ...(principal.sub_account ? { subAccountId: principal.sub_account } : {}),
    },
    {
      secret: tokens.secret,
      issuer: tokens.issuer,
      audience: streamTokenAudience(tokens.audience),
      accessTtlSeconds: seconds,
      ...(tokens.keyId ? { keyId: tokens.keyId } : {}),
    },
  );
  return streamTokenSchema.parse({ token, expiresAt: expiresAt.toISOString(), lifetimeSeconds: seconds });
}
