/**
 * What the customer app's `features/more/Agents.tsx` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { unsignedAmountSchema as decimalSchema } from './wire-amount.js';
import { researchProvenanceSchema } from './agents-research.js';

export const uuid = z.string().guid();
export const routeSchema = z.object({
  task: z.string(),
  maxOutputTokens: z.number().int().positive().safe(),
  capability: z.enum(['complete', 'stream', 'embed']),
  /** Null when the deployment publishes no rate for the task: every run of it refuses. */
  inputPerMillion: decimalSchema.nullable(),
  outputPerMillion: decimalSchema.nullable(),
  assetId: assetIdSchema.min(1),
});
export const definition = z.object({
  agentId: z.string(),
  version: z.number().int().positive().safe(),
  enabled: z.boolean(),
  tools: z.array(
    z.object({
      name: z.string(),
      module: z.string(),
      mode: z.enum(['read', 'write']),
      requiresApproval: z.boolean(),
      maxCallsPerSession: z.number().int().nullable(),
    }),
  ),
  limits: z.object({
    maxActionsPerSession: z.number().int().positive().safe(),
    maxOutputTokensPerCall: z.number().int().positive().safe(),
    maxSpendPerSession: decimalSchema.nullable(),
    allowedModules: z.array(z.string()),
    allowedTasks: z.array(z.string()),
  }),
});
export const sessionSchema = z.object({
  id: uuid,
  agentId: z.string(),
  guardrailVersion: z.number().int().positive().safe(),
  status: z.enum(['open', 'closed']),
  metered: z.boolean(),
  openedAt: z.string().datetime({ offset: true }),
  closedAt: z.string().datetime({ offset: true }).nullable(),
});
export const actionSchema = z.object({
  id: uuid,
  sessionId: uuid,
  agentId: z.string(),
  sequence: z.number().int().nonnegative().safe(),
  kind: z.enum(['session_open', 'session_close', 'completion', 'embedding', 'tool_call', 'usage_settlement']),
  status: z.enum(['executed', 'refused', 'failed']),
  tool: z.string().nullable(),
  task: z.string().nullable(),
  model: z.string().nullable(),
  inputTokens: z.string().regex(/^\d+$/),
  outputTokens: z.string().regex(/^\d+$/),
  cost: decimalSchema,
  refusalCode: z.string().nullable(),
  messageKey: z.string(),
  messageParams: z.record(z.string(), z.union([z.string(), z.number()])),
  occurredAt: z.string().datetime({ offset: true }),
});
/** A completed run (`run.complete`): the answer, its metered cost and the action it recorded. */
export const runCompleteSchema = z.object({
  text: z.string(),
  inputTokens: z.number().int(),
  outputTokens: z.number().int(),
  cost: decimalSchema,
  assetId: assetIdSchema,
  metered: z.boolean(),
  action: actionSchema,
  provenance: researchProvenanceSchema.nullable(),
});
