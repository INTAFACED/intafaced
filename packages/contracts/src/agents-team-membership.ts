import { z } from 'zod';

export const AGENTS_TEAM_MEMBERSHIP_PATH = '/internal/agents/team-membership' as const;

export const AGENTS_TEAM_BUSINESS_ROLES = [
  'admin',
  'maker',
  'checker',
  'signer',
  'editor',
  'viewer',
  'security_auditor',
  'non_signing_admin',
] as const;
export type AgentsTeamBusinessRole = (typeof AGENTS_TEAM_BUSINESS_ROLES)[number];

export const agentsTeamMembershipRequestSchema = z.object({ userId: z.string().uuid(), businessId: z.string().uuid() }).strict();
export type AgentsTeamMembershipRequest = z.infer<typeof agentsTeamMembershipRequestSchema>;

export const agentsTeamMemberSchema = z
  .object({ userId: z.string().trim().min(1).max(128), role: z.enum(AGENTS_TEAM_BUSINESS_ROLES) })
  .strict();
export type AgentsTeamMember = z.infer<typeof agentsTeamMemberSchema>;

export const agentsTeamMembershipResponseSchema = z.discriminatedUnion('ok', [
  z
    .object({
      ok: z.literal(true),
      businessId: z.string().uuid(),
      role: z.enum(AGENTS_TEAM_BUSINESS_ROLES),
      members: z.array(agentsTeamMemberSchema).min(1).max(200),
    })
    .strict(),
  z.object({ ok: z.literal(false), reason: z.enum(['not_member', 'business_closed']) }).strict(),
]);
export type AgentsTeamMembershipResponse = z.infer<typeof agentsTeamMembershipResponseSchema>;
