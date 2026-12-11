import type { Principal } from '@intafaced/auth';
import type { PostRecipeAttribution, PostRecipeCall, PostRecipeFillAttribution } from '@intafaced/ledger-client/post-recipe';
import { TradeError } from './types.js';

export const AUTH_ATTRIBUTION_MISSING = 'trade.auth_attribution_missing' as const;

const AUTH_ATTRIBUTION_MISSING_MESSAGE = 'session or API-key id is required on order/fill/ledger; trade does not invent a session';

export const HOUSE_MM_API_KEY_ID = 'house-mm' as const;

export type AuthAttribution = {
  readonly sessionId: string | null;
  readonly apiKeyId: string | null;
};

function readRequired(raw: string | null | undefined): string | null {
  if (raw === undefined || raw === null) return null;
  const trimmed = raw.trim();
  return trimmed.length === 0 ? null : trimmed;
}

export function stampAuthAttribution(input: { readonly sessionId?: string | null; readonly apiKeyId?: string | null }): AuthAttribution {
  return {
    sessionId: readRequired(input.sessionId ?? null),
    apiKeyId: readRequired(input.apiKeyId ?? null),
  };
}

function hasAuthAttribution(stamp: AuthAttribution): boolean {
  return stamp.sessionId !== null || stamp.apiKeyId !== null;
}

export function requireAuthAttribution(stamp: AuthAttribution): AuthAttribution {
  if (!hasAuthAttribution(stamp)) {
    throw new TradeError(AUTH_ATTRIBUTION_MISSING_MESSAGE, AUTH_ATTRIBUTION_MISSING);
  }
  return stamp;
}

export function attributionFromPrincipal(principal: Pick<Principal, 'sid' | 'kid'>): AuthAttribution {
  return requireAuthAttribution(
    stampAuthAttribution({
      sessionId: principal.sid,
      apiKeyId: principal.kid,
    }),
  );
}

export function attributionFromOrder(order: { readonly sessionId?: string | null; readonly apiKeyId?: string | null }): AuthAttribution {
  return requireAuthAttribution(
    stampAuthAttribution({
      sessionId: order.sessionId,
      apiKeyId: order.apiKeyId,
    }),
  );
}

export function houseMmAttribution(): AuthAttribution {
  return requireAuthAttribution(stampAuthAttribution({ sessionId: null, apiKeyId: HOUSE_MM_API_KEY_ID }));
}

export function withCallAttribution<C extends PostRecipeCall>(call: C, stamp: AuthAttribution): C & { attribution: PostRecipeAttribution } {
  return { ...call, attribution: doorStamp(stamp) };
}

export function withFillCallAttribution<C extends PostRecipeCall>(
  call: C,
  maker: AuthAttribution,
  taker: AuthAttribution,
): C & { attribution: PostRecipeFillAttribution } {
  return { ...call, attribution: { maker: doorStamp(maker), taker: doorStamp(taker) } };
}

function doorStamp(stamp: AuthAttribution): PostRecipeAttribution {
  const { sessionId, apiKeyId } = stamp;
  if (sessionId !== null) return { sessionId, apiKeyId };
  if (apiKeyId !== null) return { sessionId: null, apiKeyId };
  throw new TradeError(AUTH_ATTRIBUTION_MISSING_MESSAGE, AUTH_ATTRIBUTION_MISSING);
}
