import { fiat } from '@intafaced/config';
import type { KycCapability } from '@intafaced/contracts/identity-kyc-capabilities';
import { PayGuardRefusal, type PartialPayGuards } from '../seams/guards.js';
import type { KycGatesOf } from './identity-kyc-gates.js';

/**
 * KYC capability gate for customer withdrawals (I-kyc-compliance-07). Runs in `beforeUserMoneyWithdrawal` for fresh
 * withdrawals only (replays and recoveries already hold their funds and are never stranded).
 *
 * Fiat assets require `transfer_fiat`; crypto assets require `transfer_crypto`. A capability switched off by
 * compliance refuses `pay.guard_capability_inactive`; one not yet active refuses `pay.guard_capability_required`;
 * an unwired client when `mode: 'required'` refuses `pay.guard_kyc_gates_unwired`; a failed read throws so the
 * composer refuses `pay.guard_unavailable` (fail closed).
 */
export const GUARD_CAPABILITY_INACTIVE = 'pay.guard_capability_inactive' as const;
export const GUARD_CAPABILITY_REQUIRED = 'pay.guard_capability_required' as const;
export const GUARD_KYC_GATES_UNWIRED = 'pay.guard_kyc_gates_unwired' as const;

export type KycGatesMode = 'required' | 'off';

export interface KycCapabilityGuardDeps {
  readonly kycGatesOf?: KycGatesOf;
  readonly mode?: KycGatesMode;
}

export function requiredTransferCapability(assetId: string): KycCapability {
  return fiat(assetId) !== undefined ? 'transfer_fiat' : 'transfer_crypto';
}

export function createKycCapabilityGuards(deps: KycCapabilityGuardDeps): PartialPayGuards {
  if ((deps.mode ?? 'off') === 'off') return {};
  return {
    beforeUserMoneyWithdrawal: async (ctx) => {
      if (ctx.replay.kind !== 'fresh') return;
      if (!deps.kycGatesOf) throw new PayGuardRefusal(GUARD_KYC_GATES_UNWIRED, 'unavailable');
      const gates = await deps.kycGatesOf(ctx.userId);
      const needed = requiredTransferCapability(ctx.assetId);
      const row = gates.capabilities.find((c) => c.capability === needed);
      if (row?.state === 'inactive') throw new PayGuardRefusal(GUARD_CAPABILITY_INACTIVE, 'refused');
      if (row?.state !== 'active') throw new PayGuardRefusal(GUARD_CAPABILITY_REQUIRED, 'refused');
    },
  };
}
