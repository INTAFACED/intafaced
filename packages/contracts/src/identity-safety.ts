import { z } from 'zod';
import { withOwnerProof } from './identity-call-schemas.js';

export const EXTRA_CONTROLS = ['known_locations', 'trusted_contacts', 'secret_qr', 'video_fallback'] as const;
export type ExtraControl = (typeof EXTRA_CONTROLS)[number];

export const EXTRA_CONTROLS_ASSETS = ['USDT', 'USDC'] as const;

const allowanceAmount = z
  .string()
  .trim()
  .regex(/^(?:0|[1-9]\d{0,17})(?:\.\d{1,8})?$/, 'a decimal amount')
  .refine((v) => /[1-9]/.test(v), 'more than zero');

export const extraControlsAllowanceSchema = z.object({ amount: allowanceAmount, assetId: z.enum(EXTRA_CONTROLS_ASSETS) }).strict();

export const extraControlsSchema = z.object({
  minimum: z.number().int().positive().nullable(),
  controls: z.array(z.enum(EXTRA_CONTROLS)),
  allowance: extraControlsAllowanceSchema.nullable(),
  updatedAt: z.string().nullable(),
});

export const locationSignalSchema = z.object({ region: z.string(), at: z.string() });

export const locationConsentSchema = z.object({
  consent: z.boolean(),
  changedAt: z.string().nullable(),
  signals: z.array(locationSignalSchema),
});

export const safetyReadOutputSchema = z.object({ extraControls: extraControlsSchema, location: locationConsentSchema });
export type SafetyRead = z.infer<typeof safetyReadOutputSchema>;

export const setExtraControlsInputSchema = withOwnerProof({
  controls: z.array(z.enum(EXTRA_CONTROLS)).max(EXTRA_CONTROLS.length),
  allowance: extraControlsAllowanceSchema,
});

export const clearExtraControlsInputSchema = withOwnerProof({});

export const setLocationConsentInputSchema = z.object({ consent: z.boolean() }).strict();

export const safetyChangeOutputSchema = safetyReadOutputSchema.extend({ changed: z.boolean() });

export const extraControlsForSchema = z
  .object({
    userId: z.string().uuid(),
    controls: z.array(z.enum(EXTRA_CONTROLS)),
    allowance: extraControlsAllowanceSchema.nullable(),
  })
  .strict();
export type ExtraControlsFor = z.infer<typeof extraControlsForSchema>;
