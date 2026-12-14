import { ANTI_PHISHING_CODE_PATTERN, ANTI_PHISHING_STEP_UP_PURPOSE, ANTI_PHISHING_STEP_UP_SCOPE } from '@intafaced/contracts/identity';

export function cleanAntiPhishingCode(raw: string): string | null {
  const code = raw.trim();
  return ANTI_PHISHING_CODE_PATTERN.test(code) ? code : null;
}

export function antiPhishingStepUp(code: string, clientRequestId: string) {
  return {
    scope: ANTI_PHISHING_STEP_UP_SCOPE,
    purpose: ANTI_PHISHING_STEP_UP_PURPOSE,
    fields: { code, clientRequestId },
  };
}

const REFUSALS = new Map([
  ['identity.anti_phishing_guessable', 'refusedGuessable'],
  ['identity.anti_phishing_invalid', 'invalidCode'],
  ['identity.anti_phishing_key_unset', 'refusedKeyUnset'],
  ['identity.anti_phishing_delegated', 'refusedDelegated'],
  ['identity.anti_phishing_unreadable', 'refusedUnreadable'],
] as const);
export type AntiPhishingRefusal = 'refusedGuessable' | 'invalidCode' | 'refusedKeyUnset' | 'refusedDelegated' | 'refusedUnreadable';

export function antiPhishingRefusal(answer: { ok: boolean; reason?: string; code?: string; status?: number }): AntiPhishingRefusal | null {
  if (answer.ok || answer.reason === 'uncertain' || !answer.code) return null;
  return REFUSALS.get(answer.code as never) ?? null;
}
