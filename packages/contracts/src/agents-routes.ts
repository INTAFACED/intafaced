import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';

export const routeChangeSchema = z.object({
  id: z.string(),
  task: z.string(),
  maxOutputTokens: z.number().int(),
  inputPerMillion: z.string().nullable(),
  outputPerMillion: z.string().nullable(),
  status: z.enum(['pending', 'applied', 'withdrawn']),
  proposedBy: z.string(),
  confirmedBy: z.string().nullable(),
  createdAt: z.string(),
  decidedAt: z.string().nullable(),
});
export type RouteChange = z.infer<typeof routeChangeSchema>;

export const routeSnapshotSchema = z.object({
  maxOutputTokens: z.number().int(),
  inputPerMillion: z.string().nullable(),
  outputPerMillion: z.string().nullable(),
});

export const routeDeskRowSchema = z.object({
  task: z.string(),
  capability: z.enum(['complete', 'stream', 'embed']),
  providerId: z.string(),
  model: z.string(),
  providerSource: z.literal('configuration'),
  maxOutputTokens: z.number().int(),
  inputPerMillion: z.string().nullable(),
  outputPerMillion: z.string().nullable(),
  nextRate: z.object({ inputPerMillion: z.string().nullable(), outputPerMillion: z.string().nullable(), from: z.string() }).nullable(),
  assetId: assetIdSchema,
  engine: z.enum(['sandbox', 'live', 'unknown']),
  metered: z.boolean(),
  pending: routeChangeSchema.nullable(),
  lastChange: routeChangeSchema.nullable(),
});

export const routeAuditRowSchema = z.object({
  id: z.string(),
  at: z.string(),
  changeId: z.string(),
  task: z.string(),
  action: z.enum(['propose', 'withdraw', 'confirm']),
  operatorId: z.string(),
  proposedBy: z.string(),
  before: routeSnapshotSchema,
  after: routeSnapshotSchema,
});

export const routeDeskSchema = z.object({
  routes: z.array(routeDeskRowSchema),
  audit: z.array(routeAuditRowSchema),
});
export type RouteDesk = z.infer<typeof routeDeskSchema>;
