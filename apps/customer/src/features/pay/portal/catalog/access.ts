import { useMerchantAccess } from '../access/MerchantAccess';

export function useMayAddProducts(): { allowed: boolean; unverified: boolean } {
  const { access, can } = useMerchantAccess();
  const unverified = access.status === 'ready' && access.kybStatus !== 'approved';
  return { allowed: can('products.manage') && !unverified, unverified: can('products.manage') && unverified };
}
