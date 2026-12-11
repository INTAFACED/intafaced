import { MERCHANT_NAME_MAX, cleanMerchantName } from '@intafaced/contracts/pay-call-schemas';

export interface MerchantNames {
  displayName: string | null;
  legalName: string | null;
}

export function resolveMerchantNames(input: {
  displayName?: string | null | undefined;
  legalName?: string | null | undefined;
  settlementPrefs?: Record<string, unknown> | undefined;
}): MerchantNames {
  const details = input.settlementPrefs?.businessDetails;
  const fromPrefs =
    details !== null && typeof details === 'object' ? cleanMerchantName((details as Record<string, unknown>).legalName) : null;
  const legalName = cleanMerchantName(input.legalName) ?? fromPrefs;
  const displayName = cleanMerchantName(input.displayName) ?? legalName;
  return { displayName, legalName };
}

export { MERCHANT_NAME_MAX, cleanMerchantName };
