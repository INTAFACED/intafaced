import type { ReactElement } from 'react';
import { MerchantAccessContext, type MerchantAccessValue } from './MerchantAccess';
import { ownerOnlyReason, type MoneyKind } from './money-step';

export function withMoneyAccess(page: ReactElement, allowed: boolean): ReactElement {
  const sessionScopes = new Set(['pay:read', 'pay:write']);
  const value = {
    sessionScopes,
    moneyReason: (kind: MoneyKind) => (allowed ? null : ownerOnlyReason(kind)),
  } as unknown as MerchantAccessValue;
  return <MerchantAccessContext.Provider value={value}>{page}</MerchantAccessContext.Provider>;
}
