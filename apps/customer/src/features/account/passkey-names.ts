import type { StepUpBegin } from './security-step-up';

const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u;
export function cleanName(raw: string): string | null {
  const name = raw.trim();
  return name.length >= 1 && name.length <= 64 && !CONTROL.test(name) ? name : null;
}

export function renameStepUp(credentialId: string, label: string, clientRequestId: string): StepUpBegin {
  return {
    scope: 'identity.step_up.passkey_rename',
    purpose: 'account.passkey.rename',
    target: credentialId,
    fields: { credentialId, label, clientRequestId },
  };
}

export function secondStepStepUp(on: boolean, clientRequestId: string): StepUpBegin {
  return {
    scope: 'identity.step_up.passkey_second_step',
    purpose: 'account.passkey.secondStep',
    target: clientRequestId,
    fields: { on: on ? 'on' : 'off', clientRequestId },
  };
}
