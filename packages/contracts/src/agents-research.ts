import { z } from 'zod';

export const RESEARCH_REFUSALS = ['agents.provenance_missing', 'agents.uncertainty_scale_unset'] as const;
export type ResearchRefusal = (typeof RESEARCH_REFUSALS)[number];

export const RESEARCH_ENVIRONMENTS = ['live', 'testnet', 'TEST'] as const;
export type ResearchEnvironment = (typeof RESEARCH_ENVIRONMENTS)[number];

export const researchSourceIdSchema = z.string().regex(/^S[1-9]\d{0,2}$/);

export const RESEARCH_MEASURES = ['last_price'] as const;

export const RESEARCH_ASSUMPTIONS = ['last_trade_at_observation', 'named_markets_only'] as const;

export const researchSourceSchema = z.object({
  id: researchSourceIdSchema,
  market: z.string().regex(/^[A-Z][A-Z0-9]{1,9}\/[A-Z][A-Z0-9]{1,9}$/),
  measure: z.enum(RESEARCH_MEASURES),
  value: z.string().regex(/^\d+(\.\d+)?$/),
  observedAt: z.string().datetime({ offset: true }),
});
export type ResearchSource = z.infer<typeof researchSourceSchema>;

export const researchProvenanceSchema = z.object({
  sources: z.array(researchSourceSchema).min(1),
  observedAt: z.string().datetime({ offset: true }),
  environment: z.enum(RESEARCH_ENVIRONMENTS),
  assumptions: z.array(z.enum(RESEARCH_ASSUMPTIONS)),
  uncertainty: z.object({
    level: z.string().min(1),
    scale: z.array(z.string().min(1)).min(2),
    unsupportedCount: z.number().int().min(0),
    claimCount: z.number().int().min(0),
  }),
  unsupported: z.array(z.string().min(1)),
  notAdvice: z.literal(true),
});
export type ResearchProvenance = z.infer<typeof researchProvenanceSchema>;
