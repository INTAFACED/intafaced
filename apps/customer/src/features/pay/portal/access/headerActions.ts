import type { BusinessPayApi } from '../../pay-api';
import { chromeCopy } from '../chrome/copy';
import type { PortalRoom } from '../routes';
import type { Need } from './capabilities';
import { isMoneyScope, moneyKindOf, moneyReasonFor, ownerOnlyReason } from './money-step';
import type { MerchantAccessValue } from './MerchantAccess';

type Gate = { scope: string; asks?: true } | { need: Need };
const GATES: Partial<Record<PortalRoom, Gate>> = {
  refunds: { scope: 'pay:refund' },
  payouts: { scope: 'pay:payout', asks: true },
  money: { scope: 'pay:payout', asks: true },
  settlements: { scope: 'pay:payout', asks: true },
  'payout-destinations': { scope: 'pay:payout' },
  payments: { scope: 'pay:write' },
  payment: { scope: 'pay:write' },
  links: { scope: 'pay:write' },
  link: { scope: 'pay:write' },
  dashboard: { scope: 'pay:write' },
  team: { need: 'team.manage' },
  'report-exports': { need: 'exports.create' },
};

export function headerActionReason(
  room: PortalRoom,
  access: Pick<MerchantAccessValue, 'access' | 'can'>,
  pay: Pick<BusinessPayApi, 'access' | 'authority'> | null,
): string | null {
  const gate = GATES[room];
  if (!gate) return null;
  if (access.access.status !== 'ready') return chromeCopy.t('headerActionWaiting');
  if ('need' in gate) return access.can(gate.need) ? null : chromeCopy.t('headerActionNoRole');
  const refusal = pay?.access(gate.scope) ?? null;
  if (pay && !refusal) return null;
  if (isMoneyScope(gate.scope)) {
    const kind = moneyKindOf(gate.scope);
    const act = kind === 'payout' && gate.asks ? 'request' : 'send';
    const reason = moneyReasonFor(kind, access.access, act);
    if (act === 'request' && reason === null) return null;
    return reason ?? ownerOnlyReason(kind);
  }
  return refusal ? refusal.message : chromeCopy.t('headerActionNoRole');
}
