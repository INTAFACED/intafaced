import type { Principal } from '@intafaced/auth';
import { TradeError } from '../spot/types.js';

export interface AlgoPlaceGrant {
  readonly scopes: readonly string[];
  readonly sid: string;
  readonly tier: Principal['tier'];
  readonly mfa: boolean;
  readonly sub_account?: string;
  readonly kid?: string;
  readonly key_env?: Principal['key_env'];
}

export function principalFromAlgoGrant(input: { userId: string; grant: AlgoPlaceGrant; expiresAt: Date; now: Date }): Principal {
  if (input.now.getTime() >= input.expiresAt.getTime()) {
    throw new TradeError('algo place grant expired with the schedule — refusing to place', 'trade.algo_principal_unavailable');
  }
  if (!input.grant.scopes.includes('trade:write')) {
    throw new TradeError('stored algo place grant is missing trade:write — refusing to mint authority', 'trade.algo_principal_unavailable');
  }
  return {
    sub: input.userId,
    userId: input.userId,
    sid: input.grant.sid,
    scopes: [...input.grant.scopes],
    tier: input.grant.tier,
    mfa: input.grant.mfa,
    expiresAt: input.expiresAt,
    ...(input.grant.sub_account ? { sub_account: input.grant.sub_account } : {}),
    ...(input.grant.kid ? { kid: input.grant.kid } : {}),
    ...(input.grant.key_env ? { key_env: input.grant.key_env } : {}),
  };
}
