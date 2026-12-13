import { z } from 'zod';

export const ACADEMY_PERMISSIONS = [
  'content.edit',
  'content.publish',
  'content.delete',
  'grade',
  'enrol',
  'reports',
  'certificates',
  'comments',
  'coaching',
  'refund.request',
  'financial.view',
  'discussion.moderate',
  'discussion.endorse',
  'discussion.assign',
  'roles.assign',
] as const;
export type AcademyPermission = (typeof ACADEMY_PERMISSIONS)[number];

export const ACADEMY_BUILTIN_ROLES = [
  'admin',
  'instructor',
  'author',
  'staff',
  'limited_staff',
  'data_researcher',
  'discussion_admin',
  'moderator',
  'community_ta',
] as const;
export type AcademyBuiltinRole = (typeof ACADEMY_BUILTIN_ROLES)[number];

export const ACADEMY_BUILTIN_ROLE_PERMISSIONS: Readonly<Record<AcademyBuiltinRole, readonly AcademyPermission[]>> = {
  admin: ACADEMY_PERMISSIONS,
  instructor: [
    'content.edit',
    'content.publish',
    'content.delete',
    'grade',
    'enrol',
    'reports',
    'certificates',
    'comments',
    'coaching',
    'discussion.moderate',
    'discussion.endorse',
    'discussion.assign',
    'roles.assign',
  ],
  author: ['content.edit', 'content.publish', 'content.delete', 'reports', 'discussion.assign'],
  staff: ['content.edit', 'grade', 'enrol', 'reports', 'comments', 'coaching', 'discussion.moderate', 'discussion.endorse'],
  limited_staff: ['reports'],
  data_researcher: ['reports'],
  discussion_admin: ['discussion.moderate', 'discussion.endorse', 'discussion.assign'],
  moderator: ['discussion.moderate', 'discussion.endorse'],
  community_ta: ['discussion.endorse'],
};

export const ACADEMY_DISCUSSION_ROLES: readonly AcademyBuiltinRole[] = ['discussion_admin', 'moderator', 'community_ta'];

const reason = z.string().trim().max(500);
const requestId = z.string().trim().min(1).max(200);
export const academyCustomRoleNameSchema = z
  .string()
  .trim()
  .min(3)
  .max(48)
  .regex(/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/)
  .refine((n) => !(ACADEMY_BUILTIN_ROLES as readonly string[]).includes(n), { message: 'that name is a built-in role' });

export const academyRoleRefSchema = z.union([z.enum(ACADEMY_BUILTIN_ROLES), z.string().regex(/^custom:[0-9a-f-]{36}$/)]);
export type AcademyRoleRef = z.infer<typeof academyRoleRefSchema>;

export const academyRoleSchema = z.object({
  ref: z.string(),
  name: z.string(),
  kind: z.enum(['builtin', 'custom']),
  permissions: z.array(z.enum(ACADEMY_PERMISSIONS)),
  active: z.boolean(),
  holders: z.number().int().nonnegative(),
});
export type AcademyRole = z.infer<typeof academyRoleSchema>;

export const academyRolesSchema = z.object({
  roles: z.array(academyRoleSchema),
  permissions: z.array(z.enum(ACADEMY_PERMISSIONS)),
  customRoleLimit: z.number().int().positive().nullable(),
  customRoles: z.number().int().nonnegative(),
});
export type AcademyRoles = z.infer<typeof academyRolesSchema>;

export const academySaveCustomRoleInputSchema = z
  .object({
    name: academyCustomRoleNameSchema,
    permissions: z.array(z.enum(ACADEMY_PERMISSIONS)).min(1).max(ACADEMY_PERMISSIONS.length),
    reason,
    requestId,
  })
  .strict();
export type AcademySaveCustomRoleInput = z.infer<typeof academySaveCustomRoleInputSchema>;

export const academySetCustomRoleActiveInputSchema = z.object({ roleId: z.string().guid(), active: z.boolean(), reason }).strict();

export const academyTeamHolderSchema = z.object({
  accountId: z.string().guid(),
  role: z.string(),
  roleName: z.string(),
  active: z.boolean(),
  since: z.iso.datetime({ offset: true }),
});
export const academyTeamChangeSchema = z.object({
  id: z.string().guid(),
  kind: z.enum(['assign', 'revoke']),
  accountId: z.string().guid(),
  role: z.string(),
  roleName: z.string(),
  reason: z.string(),
  proposedBy: z.string().guid(),
  proposedAt: z.iso.datetime({ offset: true }),
  state: z.enum(['pending', 'confirmed']),
  confirmedBy: z.string().guid().nullable(),
  confirmedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type AcademyTeamChange = z.infer<typeof academyTeamChangeSchema>;
export const academyCourseTeamSchema = z.object({
  courseId: z.string().guid().nullable(),
  holders: z.array(academyTeamHolderSchema),
  changes: z.array(academyTeamChangeSchema),
  yourPermissions: z.array(z.enum(ACADEMY_PERMISSIONS)),
  narrowed: z.boolean(),
});
export type AcademyCourseTeam = z.infer<typeof academyCourseTeamSchema>;
export const academyCourseTeamInputSchema = z.object({ courseId: z.string().guid().nullable() }).strict();

export const academyProposeTeamChangeInputSchema = z
  .object({
    courseId: z.string().guid().nullable(),
    accountId: z.string().guid(),
    role: academyRoleRefSchema,
    kind: z.enum(['assign', 'revoke']),
    reason,
    requestId,
  })
  .strict();
export type AcademyProposeTeamChangeInput = z.infer<typeof academyProposeTeamChangeInputSchema>;
export const academyConfirmTeamChangeInputSchema = z.object({ changeId: z.string().guid() }).strict();

export const academyReportDiscussionPostInputSchema = z
  .object({ postId: z.string().guid(), reason: z.string().trim().min(1).max(500) })
  .strict();
export const academyReportDiscussionPostResultSchema = z.object({
  postId: z.string().guid(),
  reported: z.boolean(),
});

export const academyModerationReportSchema = z.object({
  postId: z.string().guid(),
  courseId: z.string().guid(),
  courseSlug: z.string(),
  courseTitle: z.string(),
  threadId: z.string().guid(),
  isReply: z.boolean(),
  title: z.string().nullable(),
  body: z.string(),
  authorId: z.string().guid(),
  anonymous: z.boolean(),
  postedAt: z.iso.datetime({ offset: true }),
  reports: z.number().int().positive(),
  reasons: z.array(z.string()),
  firstReportedAt: z.iso.datetime({ offset: true }),
  mayModerate: z.boolean(),
});
export type AcademyModerationReport = z.infer<typeof academyModerationReportSchema>;

export const ACADEMY_MODERATION_ACTIONS = ['delete', 'bulk_delete'] as const;
export const academyModerationEventSchema = z.object({
  id: z.string().guid(),
  courseId: z.string().guid(),
  action: z.enum(ACADEMY_MODERATION_ACTIONS),
  postId: z.string().guid().nullable(),
  authorId: z.string().guid(),
  posts: z.number().int().nonnegative(),
  actorId: z.string().guid(),
  reason: z.string(),
  recordedAt: z.iso.datetime({ offset: true }),
});
export type AcademyModerationEvent = z.infer<typeof academyModerationEventSchema>;

export const ACADEMY_MODERATION_LIST_MAX = 200;
export const academyModerationQueueInputSchema = z
  .object({ courseId: z.string().guid().nullable(), limit: z.number().int().min(1).max(ACADEMY_MODERATION_LIST_MAX) })
  .strict();
export const academyModerationQueueSchema = z.object({
  reports: z.array(academyModerationReportSchema),
  events: z.array(academyModerationEventSchema),
  mayWrite: z.boolean(),
});
export type AcademyModerationQueue = z.infer<typeof academyModerationQueueSchema>;

export const academyDeleteDiscussionPostInputSchema = z.object({ postId: z.string().guid(), reason }).strict();
export const academyBulkDeleteUserPostsInputSchema = z
  .object({ courseId: z.string().guid(), authorId: z.string().guid(), reason })
  .strict();
export const academyModerationResultSchema = z.object({ event: academyModerationEventSchema });
