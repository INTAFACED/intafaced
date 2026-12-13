import { z } from 'zod';

export const QUANT_DISCLOSURE_ERROR_CODES = [
  'quant.disclosure_unset',
  'quant.disclosure_version_stale',
  'quant.disclosure_not_accepted',
  'quant.studio_not_found',
] as const;
export type QuantDisclosureErrorCode = (typeof QUANT_DISCLOSURE_ERROR_CODES)[number];

export const QUANT_DISCLOSURE_TEXT_MAX = 20_000;
export const QUANT_DISCLOSURE_REASON_MAX = 500;

const positiveInt = z.number().int().min(1).max(2_147_483_647);
const strategyId = z.string().trim().min(1).max(128);
const idempotencyKey = z.string().trim().min(1).max(128);

export const quantDisclosureCurrentSchema = z.discriminatedUnion('published', [
  z.object({ published: z.literal(false) }),
  z.object({
    published: z.literal(true),
    version: positiveInt,
    text: z.string().min(1).max(QUANT_DISCLOSURE_TEXT_MAX),
    publishedAt: z.string().datetime(),
  }),
]);
export type QuantDisclosureCurrent = z.infer<typeof quantDisclosureCurrentSchema>;

export function quantDisclosureAcceptKey(strategy: string, strategyVersion: number, disclosureVersion: number): string {
  return `quant.disclose:${strategy}:v${strategyVersion}:${disclosureVersion}`;
}

export const quantDisclosureStatusInputSchema = z.object({
  strategyId,
  strategyVersion: positiveInt,
});
export type QuantDisclosureStatusInput = z.infer<typeof quantDisclosureStatusInputSchema>;

export const quantDisclosureStatusOutputSchema = z.object({
  strategyId,
  strategyVersion: positiveInt,
  disclosure: quantDisclosureCurrentSchema,
  accepted: z.boolean(),
  acceptedAt: z.string().datetime().nullable(),
});
export type QuantDisclosureStatusOutput = z.infer<typeof quantDisclosureStatusOutputSchema>;

export const quantDisclosureAcceptInputSchema = z.object({
  strategyId,
  strategyVersion: positiveInt,
  disclosureVersion: positiveInt,
});
export type QuantDisclosureAcceptInput = z.infer<typeof quantDisclosureAcceptInputSchema>;

export const quantDisclosureAcceptOutputSchema = z.object({
  strategyId,
  strategyVersion: positiveInt,
  disclosureVersion: positiveInt,
  acceptedAt: z.string().datetime(),
  key: z.string().min(1).max(256),
});
export type QuantDisclosureAcceptOutput = z.infer<typeof quantDisclosureAcceptOutputSchema>;

export const quantDisclosurePublishInputSchema = z.object({
  text: z.string().trim().min(1).max(QUANT_DISCLOSURE_TEXT_MAX),
  reason: z.string().trim().min(1).max(QUANT_DISCLOSURE_REASON_MAX),
  idempotencyKey,
});
export type QuantDisclosurePublishInput = z.infer<typeof quantDisclosurePublishInputSchema>;

export const quantDisclosurePublishOutputSchema = z.object({
  version: positiveInt,
  publishedAt: z.string().datetime(),
});
export type QuantDisclosurePublishOutput = z.infer<typeof quantDisclosurePublishOutputSchema>;

export const quantDisclosureCountsOutputSchema = z.object({
  versions: z.array(
    z.object({
      version: positiveInt,
      publishedAt: z.string().datetime(),
      acceptances: z.number().int().min(0),
    }),
  ),
  asOf: z.string().datetime(),
});
export type QuantDisclosureCountsOutput = z.infer<typeof quantDisclosureCountsOutputSchema>;
