import type { ReactElement } from 'react';
import { useOptionalMerchantAccess } from './MerchantAccess';
import { moneyReason, type MoneyKind, type PayoutAct } from './money-step';
import { DisabledAction } from './NoBusiness';

export function MoneyAction({ kind, act, children }: { kind: MoneyKind; act?: PayoutAct; children: ReactElement }) {
  const access = useOptionalMerchantAccess();
  const reason = access ? access.moneyReason(kind, act) : moneyReason(kind, null);
  return reason ? <DisabledAction action={children} reason={reason} /> : children;
}

export function useMoneyReason(kind: MoneyKind, act?: PayoutAct): string | null {
  const access = useOptionalMerchantAccess();
  return access ? access.moneyReason(kind, act) : moneyReason(kind, null);
}
