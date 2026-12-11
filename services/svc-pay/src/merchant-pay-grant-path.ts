import {
  MerchantPayScopeGrantError,
  issueMerchantPayScopes,
  type MerchantPayScope,
  type MerchantPayScopeGrantRequest,
  type OwnerMerchantPayScope,
} from '@intafaced/auth';

export type MerchantPayGrantPathRequest = MerchantPayScopeGrantRequest;

export function issueMerchantPayScopesViaGrantPath(request: MerchantPayGrantPathRequest): {
  scopes: readonly OwnerMerchantPayScope[];
  merchantId: string;
} {
  return issueMerchantPayScopes(request);
}

export type OwnerPayScopeMerchant = {
  readonly id: string;
  readonly userId: string;
  readonly kybStatus: 'none' | 'pending' | 'approved' | 'rejected';
  readonly status: 'pending' | 'active' | 'suspended' | 'closed';
  readonly parentMerchantId?: string | null;
};

export function grantedOwnerPayScopes(
  merchant: OwnerPayScopeMerchant | null,
  userId: string,
): { merchantId: string | null; scopes: readonly MerchantPayScope[] } {
  if (!merchant || merchant.userId !== userId) return { merchantId: null, scopes: [] };
  try {
    const issued = issueMerchantPayScopesViaGrantPath({
      merchantId: merchant.id,
      ownedMerchantId: merchant.id,
      actorUserId: userId,
      ownerUserId: merchant.userId,
      role: 'owner',
      kybStatus: merchant.kybStatus,
      merchantStatus: merchant.status,
      scopes: ['pay:read', 'pay:write'],
    });
    return { merchantId: issued.merchantId, scopes: issued.scopes };
  } catch (err) {
    if (err instanceof MerchantPayScopeGrantError) return { merchantId: merchant.id, scopes: [] };
    throw err;
  }
}
