import { z } from 'zod';
import {
  SECURITY_LOCK_UNLOCK_STEP_UP_PURPOSE,
  SECURITY_LOCK_UNLOCK_STEP_UP_SCOPE,
  securityLockSchema,
} from '@intafaced/contracts/identity';

export { securityLockSchema };
export const securityLockChangeSchema = securityLockSchema.extend({ changed: z.boolean() }).strict();
export type SecurityLockState = z.infer<typeof securityLockSchema>;

export function unlockStepUp(clientRequestId: string) {
  return {
    scope: SECURITY_LOCK_UNLOCK_STEP_UP_SCOPE,
    purpose: SECURITY_LOCK_UNLOCK_STEP_UP_PURPOSE,
    target: clientRequestId,
    fields: { clientRequestId },
  };
}

export function lockStage(state: SecurityLockState): 'open' | 'locked' | 'unlocking' {
  if (!state.locked) return 'open';
  return state.unlocksAt ? 'unlocking' : 'locked';
}

const REFUSALS = new Map([
  ['identity.security_lock_unlock_wait_unset', 'refusedWaitUnset'],
  ['identity.delegated_refused', 'refusedDelegated'],
] as const);
export type SecurityLockRefusal = 'refusedWaitUnset' | 'refusedDelegated';

export function securityLockRefusal(answer: { ok: boolean; reason?: string; code?: string }): SecurityLockRefusal | null {
  if (answer.ok || answer.reason === 'uncertain' || !answer.code) return null;
  return REFUSALS.get(answer.code as never) ?? null;
}
