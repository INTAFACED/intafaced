import type { RankPerks, ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { rankPerksSchema } from '@intafaced/contracts/identity';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { TradeError } from './types.js';

export interface RankPerksSource {
  perksOf(userId: string): Promise<RankPerks>;
}

export function createRankPerksClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): RankPerksSource {
  const url = baseUrl.replace(/\/$/, '');

  const sign = serviceCallSigner({ service: 'svc-trade', audience: 'svc-identity', legacySecret: internalSecret, s2s });
  const authHeaders = (target: string) => sign('', { method: 'GET', url: new URL(target), contentType: 'application/json' });

  return {
    async perksOf(userId: string): Promise<RankPerks> {
      let response: Response;
      try {
        const target = `${url}/internal/rank/${encodeURIComponent(userId)}/perks`;
        response = await fetch(target, {
          method: 'GET',
          headers: { 'content-type': 'application/json', ...authHeaders(target) },
        });
      } catch (err) {
        throw new TradeError(`rank perks unavailable: ${(err as Error).message}`, 'trade.perks_unavailable');
      }

      if (!response.ok) {
        throw new TradeError(`rank perks unavailable (${response.status})`, 'trade.perks_unavailable');
      }

      const body = await response.json();
      const parsed = rankPerksSchema.safeParse(body);
      if (!parsed.success) {
        throw new TradeError('rank perks payload did not match the published contract', 'trade.perks_unavailable');
      }

      return parsed.data;
    },
  };
}
