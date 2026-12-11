import { z } from 'zod';
import type { StepUpBegin } from './security-step-up';

const passkeyKind = z.enum(['platform', 'cross_device', 'security_key', 'unknown']);
const passkeyPurpose = z.enum(['signin', 'money_out', 'security_change']);
export type PasskeyPurpose = z.infer<typeof passkeyPurpose>;
export const PASSKEY_PURPOSES = passkeyPurpose.options;

export const passkeyList = z.object({
  passkeys: z.array(
    z.object({
      credentialId: z.string().min(1),
      label: z.string().nullable(),
      kind: passkeyKind,
      createdAt: z.string(),
      lastUsedAt: z.string().nullable(),
      purposes: z.array(passkeyPurpose).default([]),
    }),
  ),
  maxPerAccount: z.number().int().nullable(),
  secondStep: z.boolean().default(false),
});
export const renamed = z.object({ credentialId: z.string(), label: z.string().nullable() }).passthrough();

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

export function encodePurposes(purposes: readonly PasskeyPurpose[]): string {
  return [...new Set(purposes)].sort().join(',');
}

export function purposesStepUp(credentialId: string, purposes: string, clientRequestId: string): StepUpBegin {
  return {
    scope: 'identity.step_up.passkey_purposes',
    purpose: 'account.passkey.purposes',
    target: credentialId,
    fields: { credentialId, purposes, clientRequestId },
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
