import { z } from 'zod';
import { kycLadderLevelSchema } from './identity-kyc-levels.js';
import { kycReasonCodeSchema } from './identity-kyc-cases.js';

export const KYC_CAPABILITIES = ['custody_crypto', 'custody_fiat', 'transfer_crypto', 'transfer_fiat', 'trade_crypto'] as const;
export const kycCapabilitySchema = z.enum(KYC_CAPABILITIES);
export type KycCapability = z.infer<typeof kycCapabilitySchema>;

export const KYC_CAPABILITY_STATES = ['unrequested', 'pending', 'active', 'inactive'] as const;
export const kycCapabilityStateSchema = z.enum(KYC_CAPABILITY_STATES);
export type KycCapabilityState = z.infer<typeof kycCapabilityStateSchema>;

export const kycCapabilityRowSchema = z.object({
  capability: kycCapabilitySchema,
  state: kycCapabilityStateSchema,
  grantedAt: kycLadderLevelSchema.nullable(),
  reasonCode: kycReasonCodeSchema.nullable(),
  reasonText: z.string().min(1).nullable(),
  changedAt: z.string().datetime({ offset: true }).nullable(),
});
export type KycCapabilityRow = z.infer<typeof kycCapabilityRowSchema>;

export const kycCapabilitiesOutputSchema = z.object({
  mapped: z.boolean(),
  capabilities: z.array(kycCapabilityRowSchema).length(KYC_CAPABILITIES.length),
});
export type KycCapabilitiesOutput = z.infer<typeof kycCapabilitiesOutputSchema>;

export const kycGatesOutputSchema = kycCapabilitiesOutputSchema.extend({
  userId: z.string().guid(),
});
export type KycGatesOutput = z.infer<typeof kycGatesOutputSchema>;
