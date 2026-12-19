import { z } from 'zod';

export const QUANT_TEAM_ROLES = ['view', 'edit'] as const;
export type QuantTeamRole = (typeof QUANT_TEAM_ROLES)[number];

export const QUANT_SUPPORT_GRANT_MAX_SECONDS = 604_800;
export const QUANT_SUPPORT_GRANT_MIN_SECONDS = 30;

export const quantCollaboratorSchema = z.object({
  memberId: z.string().guid(),
  role: z.enum(QUANT_TEAM_ROLES),
  liveControl: z.boolean(),
  addedAt: z.string(),
  updatedAt: z.string(),
});
export type QuantCollaborator = z.infer<typeof quantCollaboratorSchema>;

export const quantEditLockSchema = z.object({
  held: z.boolean(),
  holderId: z.string().guid().nullable(),
  mine: z.boolean(),
  expiresAt: z.string().nullable(),
});
export type QuantEditLock = z.infer<typeof quantEditLockSchema>;

export const quantSupportReadSchema = z.object({
  readAt: z.string(),
  reader: z.string(),
  granted: z.boolean(),
});

export const quantSupportGrantSchema = z.object({
  grantId: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
  active: z.boolean(),
});
export type QuantSupportGrant = z.infer<typeof quantSupportGrantSchema>;

export const quantTeamSchema = z.object({
  strategyId: z.string(),
  ownerId: z.string().guid(),
  collaborators: z.array(quantCollaboratorSchema),
  lock: quantEditLockSchema,
  grants: z.array(quantSupportGrantSchema),
  reads: z.array(quantSupportReadSchema),
  asOf: z.string(),
});
export type QuantTeam = z.infer<typeof quantTeamSchema>;

export const quantSharedStrategySchema = z.object({
  strategyId: z.string(),
  ownerId: z.string().guid(),
  name: z.string(),
  version: z.number().int().positive(),
  role: z.enum(QUANT_TEAM_ROLES),
  liveControl: z.boolean(),
});
export const quantSharedListSchema = z.object({ accountId: z.string().guid(), strategies: z.array(quantSharedStrategySchema) });

export const quantSharedOpenSchema = z.object({
  strategyId: z.string(),
  ownerId: z.string().guid(),
  role: z.enum(QUANT_TEAM_ROLES),
  liveControl: z.boolean(),
  name: z.string(),
  version: z.number().int().positive(),
  source: z.string(),
  releaseNote: z.string(),
  versions: z.array(z.object({ version: z.number().int().positive(), name: z.string(), createdAt: z.string(), releaseNote: z.string() })),
  lock: quantEditLockSchema,
});
export type QuantSharedOpen = z.infer<typeof quantSharedOpenSchema>;

export const quantSupportSourceSchema = z.object({
  strategyId: z.string(),
  ownerId: z.string().guid(),
  name: z.string(),
  version: z.number().int().positive(),
  versions: z.number().int().nonnegative(),
  granted: z.boolean(),
  grantExpiresAt: z.string().nullable(),
  source: z.string().nullable(),
});
export type QuantSupportSource = z.infer<typeof quantSupportSourceSchema>;
