import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { MarketError } from './vendor-service.js';

export interface SlotEntitlementSource {
  entitlementOf(userId: string, signal?: AbortSignal): Promise<VendorEntitlement>;
}

export const STAKE_READ_TIMEOUT_MS = 5_000;

export interface VendorEntitlement {
  tierName: string;
  vendorSlots: number;
}

export function createStakeSource(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
  timeoutMs: number = STAKE_READ_TIMEOUT_MS,
): SlotEntitlementSource {
  const url = baseUrl.replace(/\/$/, '');
  const sign = serviceCallSigner({ service: 'svc-market', audience: 'svc-token', legacySecret: internalSecret, s2s });

  return {
    async entitlementOf(userId: string, signal?: AbortSignal): Promise<VendorEntitlement> {
      const timeout = AbortSignal.timeout(timeoutMs);
      const lifetime = signal ? AbortSignal.any([signal, timeout]) : timeout;
      let response: Response;
      try {
        const target = `${url}/internal/stake/${encodeURIComponent(userId)}`;
        response = await fetch(target, {
          method: 'GET',
          signal: lifetime,
          headers: {
            'content-type': 'application/json',
            ...sign('', { method: 'GET', url: new URL(target), contentType: 'application/json' }),
          },
        });
      } catch (err) {
        if (signal?.aborted) throw signal.reason ?? err;
        throw new MarketError(`Stake gate unavailable: ${(err as Error).message}`, 'market.stake_unavailable');
      }

      if (!response.ok) {
        throw new MarketError(`Stake gate unavailable (${response.status})`, 'market.stake_unavailable');
      }

      const body = (await response.json().catch(() => {
        if (signal?.aborted) throw signal.reason;
        return null;
      })) as { tier?: { name?: unknown; vendorSlots?: unknown } } | null;
      const slots = body?.tier?.vendorSlots;

      if (typeof slots !== 'number' || !Number.isInteger(slots) || slots < 0) {
        throw new MarketError('Stake gate returned an unusable slot entitlement', 'market.stake_unavailable');
      }

      return { tierName: typeof body?.tier?.name === 'string' ? body.tier.name : 'unknown', vendorSlots: slots };
    },
  };
}
