import { z } from 'zod';

const proposalResult = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('refuse'),
    reason: z.enum(['warehouse_dark', 'autonomous_publish', 'returns_claim', 'budget_undecided', 'inputs_missing']),
    isPublication: z.literal(false),
    published: z.literal(false),
    warehouseConfigured: z.boolean(),
    inventedReturns: z.literal(false),
    inventedBudget: z.literal(false),
  }),
  z.object({
    status: z.literal('proposal'),
    isPublication: z.literal(false),
    published: z.literal(false),
    headline: z.string(),
    inventedReturns: z.literal(false),
    inventedBudget: z.literal(false),
  }),
]);
export type ProposalResult = z.infer<typeof proposalResult>;

export const HEADLINE_MAX = 200;
export const COPY_MAX = 2000;

export function proposalRequest(headline: string, copy: string): { headline: string; copy: string } | null {
  const h = headline.trim(),
    c = copy.trim();
  if (!h || !c || h.length > HEADLINE_MAX || c.length > COPY_MAX) return null;
  return { headline: h, copy: c };
}
