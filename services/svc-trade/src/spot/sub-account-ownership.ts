import type { ServiceAuthMode, ServiceSigner, SubAccountOwnership } from '@intafaced/contracts';
import { subAccountOwnershipSchema } from '@intafaced/contracts/identity';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { TradeError } from './types.js';

export interface SubAccountOwnershipSource {
  get(subAccountId: string): Promise<SubAccountOwnership | null>;
}

export class NoSubAccounts implements SubAccountOwnershipSource {
  async get(): Promise<SubAccountOwnership | null> {
    return null;
  }
}

export function createSubAccountOwnershipClient(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
): SubAccountOwnershipSource {
  const url = baseUrl.replace(/\/$/, '');
  const sign = serviceCallSigner({ service: 'svc-trade', audience: 'svc-identity', legacySecret: internalSecret, s2s });
  const authHeaders = (target: string) => sign('', { method: 'GET', url: new URL(target), contentType: 'application/json' });

  return {
    async get(subAccountId: string): Promise<SubAccountOwnership | null> {
      let response: Response;
      try {
        const target = `${url}/internal/sub-accounts/${encodeURIComponent(subAccountId)}`;
        response = await fetch(target, {
          method: 'GET',
          headers: { 'content-type': 'application/json', ...authHeaders(target) },
        });
      } catch (err) {
        throw new TradeError(`sub-account ownership unavailable: ${(err as Error).message}`, 'trade.sub_account_unavailable');
      }

      if (response.status === 404) return null;

      if (!response.ok) {
        throw new TradeError(`sub-account ownership unavailable (${response.status})`, 'trade.sub_account_unavailable');
      }

      const body: unknown = await response.json();
      const parsed = subAccountOwnershipSchema.safeParse(body);
      if (!parsed.success) {
        throw new TradeError('sub-account ownership payload did not match the published contract', 'trade.sub_account_unavailable');
      }

      return parsed.data;
    },
  };
}

export async function assertSubAccountOwned(source: SubAccountOwnershipSource, userId: string, subAccountId: string): Promise<void> {
  const row = await source.get(subAccountId);
  if (!row || row.parentUserId !== userId) {
    throw new TradeError('sub-account not found', 'trade.sub_account_denied');
  }
  if (row.revoked) {
    throw new TradeError('sub-account is revoked', 'trade.sub_account_revoked');
  }
}
