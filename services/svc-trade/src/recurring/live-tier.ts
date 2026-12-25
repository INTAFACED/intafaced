import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { accountStateSchema } from '@intafaced/contracts/identity';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { tradeTier, type Principal } from '@intafaced/auth';

const LIVE_TIER_TIMEOUT_MS = 5_000;

export class LiveTierError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'LiveTierError';
  }
}

export interface LiveTierSource {
  tierOf(userId: string): Promise<Principal['tier']>;
}

export function createLiveTierClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): LiveTierSource {
  const url = baseUrl.replace(/\/$/, '');
  const sign = serviceCallSigner({ service: 'svc-trade', audience: 'svc-identity', legacySecret: internalSecret, s2s });
  return {
    async tierOf(userId: string) {
      const target = `${url}/internal/account/${encodeURIComponent(userId)}`;
      let response: Response;
      try {
        response = await fetch(target, {
          method: 'GET',
          signal: AbortSignal.timeout(LIVE_TIER_TIMEOUT_MS),
          headers: {
            'content-type': 'application/json',
            ...sign('', { method: 'GET', url: new URL(target), contentType: 'application/json' }),
          },
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new LiveTierError(`account state unavailable: ${msg}`, 'trade.live_tier_unavailable', 503);
      }
      if (!response.ok) throw new LiveTierError(`account state unavailable (${response.status})`, 'trade.live_tier_unavailable', 503);
      const parsed = accountStateSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success)
        throw new LiveTierError('account state did not match the published contract', 'trade.live_tier_unavailable', 503);
      return tradeTier({ tier: parsed.data.kycTier, trd: parsed.data.tradingCleared === true });
    },
  };
}
