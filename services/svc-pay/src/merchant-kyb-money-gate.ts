import type { ValueMovementPolicy } from './rails/posture.js';

export type MerchantKybStatus = 'none' | 'pending' | 'approved' | 'rejected';

export const PAY_KYB_REQUIRED_CODE = 'pay.kyb_required' as const;

export type MerchantKybMoneyGateInput = {
  merchantId: string;
  status: string;
  kybStatus: MerchantKybStatus;
  valueMovement: ValueMovementPolicy;
};

export function merchantKybMoneyGateRefusal(
  input: MerchantKybMoneyGateInput,
): { code: typeof PAY_KYB_REQUIRED_CODE; message: string; detail: { kybStatus: MerchantKybStatus } } | null {
  if (input.kybStatus === 'approved') return null;
  if (input.valueMovement !== 'live-only' && input.kybStatus !== 'rejected') return null;
  const requirement = input.valueMovement === 'live-only' ? 'live acquiring requires approved KYB' : 'rejected KYB cannot transact';
  return {
    code: PAY_KYB_REQUIRED_CODE,
    message: `Merchant ${input.merchantId} KYB is ${input.kybStatus}; ${requirement}`,
    detail: { kybStatus: input.kybStatus },
  };
}
