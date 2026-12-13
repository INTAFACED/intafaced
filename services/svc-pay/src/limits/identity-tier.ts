import { accountStateSchema } from '@intafaced/contracts/identity';
import type { KycTierOf } from './guards.js';
import { createIdentityGet, type IdentityReadOptions } from './identity-get.js';

export type IdentityKycTierOptions = IdentityReadOptions;

export function createIdentityKycTierClient(options: IdentityKycTierOptions): KycTierOf {
  const get = createIdentityGet(options, 'identity KYC tier client');
  return async (userId) => {
    const body = await get(`/internal/account/${encodeURIComponent(userId)}`, 'KYC tier');
    const parsed = accountStateSchema.safeParse(body);
    if (!parsed.success) throw new Error('identity answered off the published account contract: KYC tier not read');
    if (parsed.data.userId !== userId) throw new Error('identity answered for a different user: KYC tier not read');
    return parsed.data.kycTier;
  };
}
