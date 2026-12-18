import { assertIdentityLevel, EligibilityError, type EligibilityStore } from './derivatives-eligibility.js';

export interface DerivativesAccessSubject {
  readonly userId: string;
  readonly tier: string | null;
  readonly region: string | null;
}

export type DerivativesAccessGate = (subject: DerivativesAccessSubject) => Promise<void>;

export function derivativesAccessGate(deps: { readonly eligibility: EligibilityStore }): DerivativesAccessGate {
  return async (subject) => {
    await assertIdentityLevel(deps.eligibility, { userId: subject.userId, tier: subject.tier });
  };
}

export function isDerivativesAccessError(err: unknown): err is EligibilityError {
  return err instanceof EligibilityError;
}

export function presentDerivativesAccessError(err: EligibilityError): {
  error: string;
  message: string;
  [detail: string]: unknown;
} {
  return { ...err.detail, error: err.code, message: err.message };
}
