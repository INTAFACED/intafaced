export interface SandboxFundSettings {
  readonly fundAmount: string | null;
  readonly resetsPerDay: number | null;
}

const AMOUNT = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/;

export function loadSandboxFundSettings(env: Record<string, string | undefined>): SandboxFundSettings {
  const amount = env.PAY_SANDBOX_FUND_AMOUNT?.trim() ?? '';
  const resets = env.PAY_SANDBOX_RESETS_PER_DAY?.trim() ?? '';
  if (amount && (!AMOUNT.test(amount) || !/[1-9]/.test(amount))) {
    throw new Error('PAY_SANDBOX_FUND_AMOUNT must be a positive decimal with at most 6 places, or blank');
  }
  if (resets && !/^[1-9]\d{0,3}$/.test(resets)) {
    throw new Error('PAY_SANDBOX_RESETS_PER_DAY must be a positive whole number, or blank');
  }
  return { fundAmount: amount || null, resetsPerDay: resets ? Number(resets) : null };
}
