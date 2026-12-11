import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { AGENTS_TEAM_BUSINESS_ROLES } from './agents-team-membership.js';

export const AGENTS_TEAM_ROLES = ['creator', 'runner', 'approver', 'log_reader', 'spend_reader'] as const;
export type AgentsTeamRole = (typeof AGENTS_TEAM_ROLES)[number];

export const agentsTeamGrantSchema = z.object({
  role: z.enum(AGENTS_TEAM_ROLES),
  allow: z.boolean(),
  deny: z.boolean(),
  version: z.number().int().nonnegative(),
});

export const agentsTeamPoolSchema = z.object({
  assetId: assetIdSchema,
  limit: z.string(),
  allocated: z.string(),
  version: z.number().int().positive(),
});

export const agentsTeamProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  assetId: assetIdSchema,
  limit: z.string(),
  memberUserIds: z.array(z.string()),
});

export const agentsTeamViewSchema = z.object({
  businessId: z.string(),
  myRole: z.enum(AGENTS_TEAM_BUSINESS_ROLES),
  canManage: z.boolean(),
  members: z.array(
    z.object({
      userId: z.string(),
      businessRole: z.enum(AGENTS_TEAM_BUSINESS_ROLES),
      grants: z.array(agentsTeamGrantSchema),
      effective: z.array(z.enum(AGENTS_TEAM_ROLES)),
      allocation: z.string().nullable(),
      used: z.string(),
    }),
  ),
  pool: agentsTeamPoolSchema.nullable(),
  projects: z.array(agentsTeamProjectSchema),
  nextProjectSeq: z.number().int().positive(),
  used: z.string(),
});
export type AgentsTeamView = z.infer<typeof agentsTeamViewSchema>;

export const agentsTeamGrantResultSchema = z.object({ grant: agentsTeamGrantSchema, replayed: z.boolean() });

export const agentsTeamPoolResultSchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), pool: agentsTeamPoolSchema, replayed: z.boolean() }),
  z.object({ ok: z.literal(false), code: z.literal('agents.pool_allocation_unset'), memberUserIds: z.array(z.string()) }),
]);

export const agentsTeamProjectResultSchema = z.object({ project: agentsTeamProjectSchema, replayed: z.boolean() });

export const agentsTeamRunSessionSchema = z.object({ sessionId: z.string(), agentId: z.string(), businessId: z.string() });

export const agentsTeamRunResultSchema = z.object({
  text: z.string(),
  cost: z.string(),
  assetId: assetIdSchema,
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
});

export const agentsTeamRunClosedSchema = z.object({ sessionId: z.string(), status: z.literal('closed'), closedAt: z.string() });

export const agentsTeamHeldActionSchema = z.object({
  id: z.string(),
  seq: z.number().int().min(1),
  agentId: z.string(),
  creatorUserId: z.string(),
  tool: z.string(),
  heldBy: z.literal('agents.approval_required'),
  status: z.enum(['held', 'approved']),
  approvedBy: z.string().nullable(),
});
export type AgentsTeamHeldAction = z.infer<typeof agentsTeamHeldActionSchema>;

export const agentsTeamHeldActionResultSchema = z.object({ action: agentsTeamHeldActionSchema, replayed: z.boolean() });

export const agentsTeamUsageSchema = z.object({
  businessId: z.string(),
  assetId: assetIdSchema,
  members: z.array(
    z.object({
      userId: z.string(),
      windows: z.number().int().nonnegative(),
      sealedTotal: z.string(),
      tasks: z.array(
        z.object({
          task: z.string(),
          inputTokens: z.number().int().nonnegative(),
          outputTokens: z.number().int().nonnegative(),
          cost: z.string(),
        }),
      ),
    }),
  ),
  sealedTotal: z.string(),
  windows: z.array(
    z.object({
      userId: z.string(),
      sessionId: z.string(),
      windowId: z.string(),
      chargeKey: z.string().nullable(),
      amount: z.string(),
      owedBy: z.enum(['business', 'member']),
      state: z.enum(['settled', 'owed']),
      payment: z.object({ ref: z.string(), label: z.string() }).nullable(),
    }),
  ),
});
export type AgentsTeamUsage = z.infer<typeof agentsTeamUsageSchema>;
