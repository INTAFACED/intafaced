import { userAvailable, type LedgerClient } from '@intafaced/ledger-client';

export const ELIGIBILITY_REASONS = [
  'hold_after_password_change',
  'open_orders',
  'margin_in_use',
  'negative_balance',
  'frozen_credit',
  'wallet_removed',
  'purchase_hold',
] as const;
export type EligibilityReason = (typeof ELIGIBILITY_REASONS)[number];

export type EligibilityState = 'clear' | 'blocked' | 'unwired';

export interface EligibilityCheck {
  readonly reason: EligibilityReason;
  readonly state: EligibilityState;
  readonly detail: string | null;
}

export interface EligibilityView {
  readonly eligible: boolean;
  readonly checks: EligibilityCheck[];
}

export type CheckAnswer = { state: 'clear' } | { state: 'blocked'; detail?: string };

export type EligibilitySource = (userId: string, assetId: string) => Promise<CheckAnswer>;

export type EligibilitySources = Partial<Record<EligibilityReason, EligibilitySource>>;

const UNWIRED_BY: Record<EligibilityReason, string> = {
  hold_after_password_change: 'svc-identity does not publish the post-password-change hold here yet',
  open_orders: 'svc-trade does not publish open orders for withdrawal checks here yet',
  margin_in_use: 'svc-trade does not publish margin in use for withdrawal checks here yet',
  negative_balance: 'the ledger is not connected here',
  frozen_credit: 'svc-identity does not publish frozen credit here yet',
  wallet_removed: 'the custody wallet record is not connected here yet',
  purchase_hold: 'the purchase-hold records are not connected here',
};

export function ledgerNegativeBalanceSource(ledger: Pick<LedgerClient, 'balance'>): EligibilitySource {
  return async (userId, assetId) => {
    const { amount } = await ledger.balance(userAvailable(userId, assetId));
    return amount < 0n ? { state: 'blocked' } : { state: 'clear' };
  };
}

export function createWithdrawalEligibility(sources: EligibilitySources) {
  return {
    async read(userId: string, assetId: string): Promise<EligibilityView> {
      const checks = await Promise.all(
        ELIGIBILITY_REASONS.map(async (reason): Promise<EligibilityCheck> => {
          const source = sources[reason];
          if (!source) return { reason, state: 'unwired', detail: UNWIRED_BY[reason] };
          try {
            const answer = await source(userId, assetId);
            return { reason, state: answer.state, detail: answer.state === 'blocked' ? (answer.detail ?? null) : null };
          } catch {
            return { reason, state: 'unwired', detail: 'the check could not be answered; try again' };
          }
        }),
      );
      return { eligible: checks.every((c) => c.state === 'clear'), checks };
    },
  };
}
export type WithdrawalEligibility = ReturnType<typeof createWithdrawalEligibility>;
