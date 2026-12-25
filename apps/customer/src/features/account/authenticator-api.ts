export type StepUpScope = 'identity.step_up.totp_disable' | 'identity.step_up.totp_replace' | 'identity.step_up.recovery_codes_regenerate';
const STEP_UP_PURPOSE: Record<StepUpScope, string> = {
  'identity.step_up.totp_disable': 'account.totp.disable',
  'identity.step_up.totp_replace': 'account.totp.replace',
  'identity.step_up.recovery_codes_regenerate': 'account.recoveryCodes.regenerate',
};

export function stepUpBeginInput(scope: StepUpScope, clientRequestId: string) {
  return { scope, purpose: STEP_UP_PURPOSE[scope], target: clientRequestId, fields: { clientRequestId } };
}
