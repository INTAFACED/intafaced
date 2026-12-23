import { z } from 'zod';

export const KYC_LADDER_LEVELS = ['none', 'basic', 'full', 'institutional'] as const;
export const kycLadderLevelSchema = z.enum(KYC_LADDER_LEVELS);
export type KycLadderLevel = z.infer<typeof kycLadderLevelSchema>;

export const KYC_LADDER_FEATURES = ['deposit', 'withdraw', 'trade', 'card', 'earn', 'rewards'] as const;
export const kycLadderFeatureSchema = z.enum(KYC_LADDER_FEATURES);
export type KycLadderFeature = z.infer<typeof kycLadderFeatureSchema>;

/** Screens a person can open below the level they need. Each shows the refusal; Account lists it with the same level. */
export const KYC_GATED_SCREENS = ['deposit', 'spaces', 'person_to_person', 'value_change', 'assistant_orders'] as const;
export const kycGatedScreenSchema = z.enum(KYC_GATED_SCREENS);
export type KycGatedScreen = z.infer<typeof kycGatedScreenSchema>;

export const KYC_REQUIREMENT_KEYS = [
  'email',
  'phone',
  'legal_name',
  'date_of_birth',
  'residential_address',
  'nationality',
  'occupation',
  'tax_id',
  'id_document',
  'face_photo',
  'liveness',
  'proof_of_address',
  'questionnaire',
  'tax_certification',
  'source_of_funds',
] as const;
export const kycRequirementKeySchema = z.enum(KYC_REQUIREMENT_KEYS);
export type KycRequirementKey = z.infer<typeof kycRequirementKeySchema>;

export const kycLadderFeatureStateSchema = z.discriminatedUnion('state', [
  z.object({ feature: kycLadderFeatureSchema, state: z.literal('allowed'), perOffer: z.boolean() }).strict(),
  z
    .object({ feature: kycLadderFeatureSchema, state: z.literal('needs_level'), level: kycLadderLevelSchema, perOffer: z.boolean() })
    .strict(),
  z
    .object({ feature: kycLadderFeatureSchema, state: z.literal('blocked'), code: z.string().min(1).max(64), perOffer: z.boolean() })
    .strict(),
]);
export type KycLadderFeatureState = z.infer<typeof kycLadderFeatureStateSchema>;

export const kycLevelRequirementsSchema = z.discriminatedUnion('published', [
  z.object({ published: z.literal(false) }).strict(),
  z.object({ published: z.literal(true), keys: z.array(kycRequirementKeySchema).min(1).max(KYC_REQUIREMENT_KEYS.length) }).strict(),
]);
export type KycLevelRequirements = z.infer<typeof kycLevelRequirementsSchema>;

export const kycLadderRungSchema = z
  .object({
    level: kycLadderLevelSchema,
    current: z.boolean(),
    features: z.array(kycLadderFeatureStateSchema).length(KYC_LADDER_FEATURES.length),
    requirements: kycLevelRequirementsSchema,
    reviewHours: z.number().int().positive().nullable(),
  })
  .strict();
export type KycLadderRung = z.infer<typeof kycLadderRungSchema>;

export const kycLevelsDescribeOutputSchema = z
  .object({
    held: kycLadderLevelSchema,
    region: z.string().min(1).max(8),
    regionResolved: z.boolean(),
    levels: z.array(kycLadderRungSchema).length(KYC_LADDER_LEVELS.length),
    /** The level each screen needs in this region; null where the region doesn't get it at any level. */
    screens: z
      .array(z.object({ screen: kycGatedScreenSchema, needs: kycLadderLevelSchema.nullable() }).strict())
      .max(KYC_GATED_SCREENS.length)
      .optional(),
  })
  .strict()
  .refine((v) => v.levels.every((rung, i) => rung.level === KYC_LADDER_LEVELS[i]), 'levels are in ladder order')
  .refine(
    (v) => v.levels.filter((rung) => rung.current).length === 1 && v.levels.find((r) => r.current)?.level === v.held,
    'one current rung',
  );
export type KycLevelsDescribeOutput = z.infer<typeof kycLevelsDescribeOutputSchema>;
