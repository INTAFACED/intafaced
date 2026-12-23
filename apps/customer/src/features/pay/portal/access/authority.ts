import { canOwnerWrite, type Access } from './resolve';

export type PayBusinessAuthority = {
  verified: true;
  companyId: string;
  companyName: string;
  userId: string;
  merchantId: string;
  scopes: readonly string[];
  confirmable?: readonly ('pay:refund' | 'pay:payout')[];
};

export function authorityFromAccess(
  access: Access,
  sessionUserId: string | null,
  sessionScopes: ReadonlySet<string> | null = null,
): PayBusinessAuthority | null {
  if (access.status !== 'ready' || access.role !== 'owner' || !sessionUserId) return null;
  const name = access.displayName ?? access.legalName ?? 'Your business';
  return {
    verified: true,
    companyId: access.merchantId,
    companyName: name,
    userId: sessionUserId,
    merchantId: access.merchantId,
    scopes: !canOwnerWrite(access)
      ? ['pay:read']
      : [
          'pay:read',
          'pay:write',
          ...(sessionScopes?.has('pay:refund') ? ['pay:refund'] : []),
          ...(sessionScopes?.has('pay:payout') ? ['pay:payout'] : []),
        ],
    confirmable: canOwnerWrite(access) ? ['pay:refund', 'pay:payout'] : [],
  };
}
