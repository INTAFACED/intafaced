import { chromeCopy } from '../chrome/copy';
import type { Access } from './resolve';

export type MoneyKind = 'refund' | 'payout';
export const MONEY_SCOPE: Record<MoneyKind, 'pay:refund' | 'pay:payout'> = { refund: 'pay:refund', payout: 'pay:payout' };

export const isMoneyScope = (scope: string): scope is 'pay:refund' | 'pay:payout' => scope === 'pay:refund' || scope === 'pay:payout';
export const moneyKindOf = (scope: 'pay:refund' | 'pay:payout'): MoneyKind => (scope === 'pay:refund' ? 'refund' : 'payout');

export type PayoutAct = 'send' | 'request' | 'cancel' | 'convert';

export const ownerOnlyReason = (kind: MoneyKind): string => chromeCopy.t(kind === 'refund' ? 'moneyStepRefund' : 'moneyStepPayout');

export function moneyReason(kind: MoneyKind, scopes: ReadonlySet<string> | readonly string[] | null | undefined): string | null {
  const held = scopes
    ? Array.isArray(scopes)
      ? scopes.includes(MONEY_SCOPE[kind])
      : (scopes as ReadonlySet<string>).has(MONEY_SCOPE[kind])
    : false;
  return held ? null : ownerOnlyReason(kind);
}

export function moneyReasonFor(kind: MoneyKind, access: Access, act: PayoutAct = 'send'): string | null {
  if (access.status !== 'ready') return chromeCopy.t('headerActionWaiting');
  if (kind === 'payout' && act !== 'send') {
    const held = access.capabilities;
    const mayAct =
      access.role === 'owner' ||
      (act === 'convert' ? held.has('payout.approve') : held.has('payout.request') || held.has('payout.approve'));
    if (!mayAct) return chromeCopy.t(act === 'convert' ? 'moneyStepConvert' : 'moneyStepRequest');
  } else if (access.role !== 'owner') return ownerOnlyReason(kind);
  if (access.accountStatus !== 'active') return chromeCopy.t('moneyStepInactive');
  if (access.sessionInteractive === false) return chromeCopy.t('moneyStepKeys');
  return null;
}
