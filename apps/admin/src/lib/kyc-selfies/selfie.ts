import { kycSelfieForComplianceSchema, type KycSelfieForCompliance } from '@intafaced/contracts/identity-kyc-selfie';

export function readSelfie(raw: unknown): KycSelfieForCompliance | null {
  const parsed = kycSelfieForComplianceSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
