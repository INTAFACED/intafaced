import { useOptionalMerchantAccess } from '../access/MerchantAccess';

export function useTestMode(): boolean {
  const access = useOptionalMerchantAccess()?.access;
  return access?.status === 'ready' && access.kybStatus !== null && access.kybStatus !== 'approved';
}
