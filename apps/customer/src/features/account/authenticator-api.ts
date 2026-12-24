import { stepUpBegunSchema, stepUpDoneSchema, totpReplacedSchema } from '@intafaced/contracts/identity-account-room';

export const stepUpBegun = stepUpBegunSchema;
export const stepUpDone = stepUpDoneSchema;
export const replacedAnswer = totpReplacedSchema;

export type StepUpScope = 'identity.step_up.totp_disable' | 'identity.step_up.totp_replace' | 'identity.step_up.recovery_codes_regenerate';
const STEP_UP_PURPOSE: Record<StepUpScope, string> = {
  'identity.step_up.totp_disable': 'account.totp.disable',
  'identity.step_up.totp_replace': 'account.totp.replace',
  'identity.step_up.recovery_codes_regenerate': 'account.recoveryCodes.regenerate',
};

export function stepUpBeginInput(scope: StepUpScope, clientRequestId: string) {
  return { scope, purpose: STEP_UP_PURPOSE[scope], target: clientRequestId, fields: { clientRequestId } };
}

export const isSixDigits = (value: string): boolean => /^\d{6}$/.test(value.trim());
export const isProof = (value: string): boolean => value.trim().length >= 6 && value.trim().length <= 64;
export function stepUpProof(value: string): { totpCode: string } | { recoveryCode: string } | null {
  const digits = value.replace(/\s+/g, '');
  if (/^\d+$/.test(digits)) return digits.length === 6 ? { totpCode: digits } : null;
  return isProof(value) ? { recoveryCode: value.trim() } : null;
}
