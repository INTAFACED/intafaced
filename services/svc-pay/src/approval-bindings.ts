export const PAY_WITHDRAWAL_LIMIT_CHANGE = 'pay.withdrawal_limit_change';

export function withdrawalLimitChangeFields(input: {
  tier: string;
  assetId: string;
  expectedVersion: string;
  after: string;
  reason: string;
}): Record<string, string> {
  return {
    tier: input.tier,
    assetId: input.assetId,
    expectedVersion: input.expectedVersion,
    after: input.after,
    reason: input.reason,
  };
}
