import { z } from 'zod';
import {
  BUILTIN_STAFF_ROLE_NAMES,
  STAFF_AREAS,
  STAFF_BUSINESS_USER_NOT_STAFF,
  STAFF_ENVS,
  STAFF_PERMISSION_INVALID,
  STAFF_PERMISSIONS,
  STAFF_ROLE_GRANT_EXCEEDS_HOLDER,
  STAFF_ROLE_MAPPING_UNSET,
  STAFF_SELF_GRANT,
  STAFF_VERBS,
  isStaffPermission,
  type StaffPermission,
} from '@intafaced/auth/staff-permissions';
import { STAFF_TEST_ROLE_NAMES } from '@intafaced/auth/staff-test-roster';
import { ACTION_APPROVAL_POLICY_UNSET } from './action-approval-policy.js';

export const IDENTITY_STAFF_TARGET_SERVICE = 'svc-identity' as const;

export const IDENTITY_STAFF_ACTION_TYPES = [
  'identity.staff.invite',
  'identity.staff.disable',
  'identity.staff.remove',
  'identity.roles.define',
  'identity.roles.assign',
  'identity.roles.unassign',
] as const;
export type IdentityStaffActionType = (typeof IDENTITY_STAFF_ACTION_TYPES)[number];

export const IDENTITY_STAFF_INVITE_OPEN_LINK_REFUSED = 'identity.staff_invite_open_link_refused' as const;
export const IDENTITY_ROLE_GRANT_EXCEEDS_HOLDER = STAFF_ROLE_GRANT_EXCEEDS_HOLDER;
export const IDENTITY_PERMISSION_DENIED_EXPLICIT = 'identity.permission_denied_explicit' as const;
export const IDENTITY_STAFF_LAST_FOUNDER = 'identity.staff_last_founder' as const;
export const IDENTITY_STAFF_NOT_INVITED = 'identity.staff_not_invited' as const;
export const IDENTITY_ROLE_MAPPING_UNSET = STAFF_ROLE_MAPPING_UNSET;
export const IDENTITY_BUSINESS_USER_NOT_STAFF = STAFF_BUSINESS_USER_NOT_STAFF;
export const IDENTITY_STAFF_PERMISSION_INVALID = STAFF_PERMISSION_INVALID;
export const IDENTITY_STAFF_SELF_GRANT = STAFF_SELF_GRANT;

export const IDENTITY_STAFF_REFUSAL_CODES = [
  IDENTITY_STAFF_INVITE_OPEN_LINK_REFUSED,
  IDENTITY_ROLE_GRANT_EXCEEDS_HOLDER,
  IDENTITY_PERMISSION_DENIED_EXPLICIT,
  IDENTITY_STAFF_LAST_FOUNDER,
  IDENTITY_STAFF_NOT_INVITED,
  IDENTITY_ROLE_MAPPING_UNSET,
  IDENTITY_BUSINESS_USER_NOT_STAFF,
  IDENTITY_STAFF_PERMISSION_INVALID,
  IDENTITY_STAFF_SELF_GRANT,
  ACTION_APPROVAL_POLICY_UNSET,
] as const;
export type IdentityStaffRefusalCode = (typeof IDENTITY_STAFF_REFUSAL_CODES)[number];
export const identityStaffRefusalCodeSchema = z.enum(IDENTITY_STAFF_REFUSAL_CODES);

const iso = z.string().datetime({ offset: true });
const opaqueId = z.string().trim().min(1).max(128);
const payloadHash = z.string().regex(/^sha256:[a-f0-9]{64}$/);
const requestId = z.string().trim().min(8).max(160);
const version = z
  .string()
  .max(40)
  .regex(/^(?:0|[1-9]\d*)$/);
const reason = z.string().trim().min(3).max(500);
const displayName = z.string().trim().min(1).max(120);
const email = z.string().trim().toLowerCase().email().max(254);

export const staffAreaSchema = z.enum(STAFF_AREAS);
export const staffVerbSchema = z.enum(STAFF_VERBS);
export const staffEnvSchema = z.enum(STAFF_ENVS);

export const staffPermissionSchema = z.custom<StaffPermission>((value) => isStaffPermission(value), {
  message: 'a staff permission staff:<area>:<verb>:<env> from the catalogue',
});

const permissionList = z
  .array(staffPermissionSchema)
  .max(STAFF_PERMISSIONS.length)
  .refine((list) => new Set(list).size === list.length, 'a permission is listed twice');

const isBuiltinName = (name: string): boolean => (BUILTIN_STAFF_ROLE_NAMES as readonly string[]).includes(name.trim().toLowerCase());

export const staffApprovalRefSchema = z.object({ approvalId: opaqueId, operationId: opaqueId, payloadHash }).strict();
export type StaffApprovalRef = z.infer<typeof staffApprovalRefSchema>;

export const STAFF_STATUSES = ['invited', 'active', 'disabled'] as const;
export const staffStatusSchema = z.enum(STAFF_STATUSES);
export type StaffStatus = z.infer<typeof staffStatusSchema>;

export const staffEntrySchema = z
  .object({
    staffId: opaqueId,
    userId: opaqueId.nullable(),
    displayName,
    email,
    status: staffStatusSchema,
    roleIds: z.array(opaqueId),
    lastSignInAt: iso.nullable(),
    invitedAt: iso,
    invitedBy: opaqueId,
    activatedAt: iso.nullable(),
    disabledAt: iso.nullable(),
    version,
  })
  .strict();
export type StaffEntry = z.infer<typeof staffEntrySchema>;

export const staffListInputSchema = z
  .object({
    status: staffStatusSchema.optional(),
    cursor: opaqueId.optional(),
    limit: z.number().int().min(1).max(200),
  })
  .strict();
export type StaffListInput = z.infer<typeof staffListInputSchema>;

export const staffListSchema = z.object({ staff: z.array(staffEntrySchema), nextCursor: opaqueId.nullable(), asOf: iso }).strict();
export type StaffList = z.infer<typeof staffListSchema>;

export const staffIdInputSchema = z.object({ staffId: opaqueId }).strict();
export type StaffIdInput = z.infer<typeof staffIdInputSchema>;

export const builtinStaffRoleNameSchema = z.enum(BUILTIN_STAFF_ROLE_NAMES);

const roleBase = { roleId: opaqueId, name: displayName, version };

export const staffRoleSchema = z
  .discriminatedUnion('state', [
    z
      .object({
        ...roleBase,
        kind: z.literal('builtin'),
        name: builtinStaffRoleNameSchema,
        state: z.literal('mapping_unset'),
        code: z.literal(IDENTITY_ROLE_MAPPING_UNSET),
      })
      .strict(),
    z
      .object({
        ...roleBase,
        kind: z.enum(['builtin', 'custom']),
        state: z.literal('defined'),
        allow: permissionList,
        deny: permissionList,
      })
      .strict(),
  ])
  .superRefine((role, ctx) => {
    if (role.state !== 'defined') return;
    if (role.kind === 'builtin' && !builtinStaffRoleNameSchema.safeParse(role.name).success) {
      ctx.addIssue({ code: 'custom', path: ['name'], message: 'a built-in role carries a built-in name' });
    }
    if (role.kind === 'custom' && isBuiltinName(role.name)) {
      ctx.addIssue({ code: 'custom', path: ['name'], message: 'a custom role never carries a built-in name' });
    }
  });
export type StaffRoleView = z.infer<typeof staffRoleSchema>;

export const staffRolesListInputSchema = z.object({}).strict();
export const staffRolesListSchema = z.object({ roles: z.array(staffRoleSchema), asOf: iso }).strict();
export type StaffRolesList = z.infer<typeof staffRolesListSchema>;

export const staffGetSchema = z.object({ staff: staffEntrySchema, roles: z.array(staffRoleSchema), asOf: iso }).strict();
export type StaffGet = z.infer<typeof staffGetSchema>;

const staffInviteFields = z.object({ requestId, email, displayName, roleIds: z.array(opaqueId).max(20) }).strict();
export const staffInviteInputSchema = staffInviteFields.extend({ approval: staffApprovalRefSchema }).strict();
export type StaffInviteInput = z.infer<typeof staffInviteInputSchema>;

const OPEN_LINK_FIELDS = ['openLink', 'link', 'inviteLink', 'shareLink', 'anyone'] as const;

export function readStaffInvite(
  raw: unknown,
):
  | { ok: true; input: StaffInviteInput }
  | { ok: false; code: typeof IDENTITY_STAFF_INVITE_OPEN_LINK_REFUSED }
  | { ok: false; error: z.ZodError } {
  if (raw !== null && typeof raw === 'object') {
    const body = raw as Record<string, unknown>;
    const named =
      typeof body.email === 'string' && body.email.trim() !== '' && typeof body.displayName === 'string' && body.displayName.trim() !== '';
    if (!named || OPEN_LINK_FIELDS.some((field) => field in body)) return { ok: false, code: IDENTITY_STAFF_INVITE_OPEN_LINK_REFUSED };
  }
  const parsed = staffInviteInputSchema.safeParse(raw);
  return parsed.success ? { ok: true, input: parsed.data } : { ok: false, error: parsed.error };
}

const staffStatusChangeFields = z.object({ requestId, staffId: opaqueId, reason, expectedVersion: version }).strict();
export const staffDisableInputSchema = staffStatusChangeFields.extend({ approval: staffApprovalRefSchema }).strict();
export type StaffDisableInput = z.infer<typeof staffDisableInputSchema>;

export const staffRemoveInputSchema = staffDisableInputSchema;
export type StaffRemoveInput = StaffDisableInput;

const staffRoleDefineFields = z
  .object({
    requestId,
    roleId: opaqueId.optional(),
    expectedVersion: version.optional(),
    name: displayName,
    allow: permissionList,
    deny: permissionList,
  })
  .strict();
type StaffRoleDefineShape = z.infer<typeof staffRoleDefineFields>;
function refineRoleDefine(input: StaffRoleDefineShape, ctx: z.RefinementCtx): void {
  if ((input.roleId === undefined) !== (input.expectedVersion === undefined)) {
    ctx.addIssue({ code: 'custom', path: ['expectedVersion'], message: 'roleId and expectedVersion go together' });
  }
  if (isBuiltinName(input.name)) {
    ctx.addIssue({ code: 'custom', path: ['name'], message: 'a built-in role name cannot be defined as a custom role' });
  }
  if (input.allow.length + input.deny.length === 0) {
    ctx.addIssue({ code: 'custom', path: ['allow'], message: 'a role names at least one permission' });
  }
  const denied = new Set(input.deny);
  const both = input.allow.filter((p) => denied.has(p));
  if (both.length > 0) {
    ctx.addIssue({ code: 'custom', path: ['deny'], message: `in both allow and deny: ${both.join(', ')}` });
  }
}
export const staffRoleDefineInputSchema = staffRoleDefineFields
  .extend({ approval: staffApprovalRefSchema })
  .strict()
  .superRefine(refineRoleDefine);
export type StaffRoleDefineInput = z.infer<typeof staffRoleDefineInputSchema>;

const staffRoleAssignFields = z.object({ requestId, staffId: opaqueId, roleId: opaqueId, expectedVersion: version }).strict();
export const staffRoleAssignInputSchema = staffRoleAssignFields.extend({ approval: staffApprovalRefSchema }).strict();
export type StaffRoleAssignInput = z.infer<typeof staffRoleAssignInputSchema>;

export const staffRoleUnassignInputSchema = staffRoleAssignInputSchema;
export type StaffRoleUnassignInput = StaffRoleAssignInput;

const STAFF_CHANGE_FIELD_SCHEMAS = {
  'identity.staff.invite': staffInviteFields,
  'identity.staff.disable': staffStatusChangeFields,
  'identity.staff.remove': staffStatusChangeFields,
  'identity.roles.define': staffRoleDefineFields.superRefine(refineRoleDefine),
  'identity.roles.assign': staffRoleAssignFields,
  'identity.roles.unassign': staffRoleAssignFields,
} as const;

export type StaffChangeApprovalSubject = {
  actionType: IdentityStaffActionType;
  targetService: typeof IDENTITY_STAFF_TARGET_SERVICE;
  targetId: string;
  fields: Record<string, unknown>;
};

type StaffChangeInputOf<T extends z.ZodTypeAny> = z.input<T> & { approval?: z.input<typeof staffApprovalRefSchema> };

export function staffChangeApprovalSubject(
  action: 'identity.staff.invite',
  input: StaffChangeInputOf<typeof staffInviteFields>,
): StaffChangeApprovalSubject;
export function staffChangeApprovalSubject(
  action: 'identity.staff.disable' | 'identity.staff.remove',
  input: StaffChangeInputOf<typeof staffStatusChangeFields>,
): StaffChangeApprovalSubject;
export function staffChangeApprovalSubject(
  action: 'identity.roles.define',
  input: StaffChangeInputOf<typeof staffRoleDefineFields>,
): StaffChangeApprovalSubject;
export function staffChangeApprovalSubject(
  action: 'identity.roles.assign' | 'identity.roles.unassign',
  input: StaffChangeInputOf<typeof staffRoleAssignFields>,
): StaffChangeApprovalSubject;
export function staffChangeApprovalSubject(action: IdentityStaffActionType, input: unknown): StaffChangeApprovalSubject {
  const body =
    input !== null && typeof input === 'object' && 'approval' in input
      ? Object.fromEntries(Object.entries(input).filter(([key]) => key !== 'approval'))
      : input;
  const base = { actionType: action, targetService: IDENTITY_STAFF_TARGET_SERVICE } as const;
  switch (action) {
    case 'identity.staff.invite': {
      const v = STAFF_CHANGE_FIELD_SCHEMAS[action].parse(body);
      return {
        ...base,
        targetId: `invite:${v.email}`,
        fields: { email: v.email, displayName: v.displayName, roleIds: [...v.roleIds].sort() },
      };
    }
    case 'identity.staff.disable':
    case 'identity.staff.remove': {
      const v = STAFF_CHANGE_FIELD_SCHEMAS[action].parse(body);
      return {
        ...base,
        targetId: `staff:${v.staffId}`,
        fields: { staffId: v.staffId, reason: v.reason, expectedVersion: v.expectedVersion },
      };
    }
    case 'identity.roles.define': {
      const v = STAFF_CHANGE_FIELD_SCHEMAS[action].parse(body);
      return {
        ...base,
        targetId: v.roleId === undefined ? `role:new:${v.name.toLowerCase()}` : `role:${v.roleId}`,
        fields: { name: v.name, allow: [...v.allow].sort(), deny: [...v.deny].sort(), expectedVersion: v.expectedVersion ?? null },
      };
    }
    case 'identity.roles.assign':
    case 'identity.roles.unassign': {
      const v = STAFF_CHANGE_FIELD_SCHEMAS[action].parse(body);
      return {
        ...base,
        targetId: `staff:${v.staffId}`,
        fields: { staffId: v.staffId, roleId: v.roleId, expectedVersion: v.expectedVersion },
      };
    }
  }
}

const changeAudit = {
  auditId: opaqueId,
  requestId,
  action: z.enum(IDENTITY_STAFF_ACTION_TYPES),
  actorId: opaqueId,
  occurredAt: iso,
};

export const staffChangeResultSchema = z.discriminatedUnion('outcome', [
  z
    .object({
      ...changeAudit,
      outcome: z.literal('changed'),
      approverId: opaqueId,
      staff: staffEntrySchema.nullable(),
      role: staffRoleSchema.nullable(),
    })
    .strict(),
  z
    .object({
      ...changeAudit,
      outcome: z.literal('replayed'),
      approverId: opaqueId,
      staff: staffEntrySchema.nullable(),
      role: staffRoleSchema.nullable(),
    })
    .strict(),
  z
    .object({
      ...changeAudit,
      outcome: z.literal('refused'),
      code: identityStaffRefusalCodeSchema,
      detail: z.array(z.string().max(128)).max(STAFF_PERMISSIONS.length + 1),
    })
    .strict(),
]);
export type StaffChangeResult = z.infer<typeof staffChangeResultSchema>;

export function staffChangePayloadText(subject: StaffChangeApprovalSubject): string {
  return JSON.stringify({ actionType: subject.actionType, targetId: subject.targetId, fields: subject.fields });
}

const inviteToken = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/);

export const IDENTITY_STAFF_INVITE_TTL_UNSET = 'identity.staff_invite_ttl_unset' as const;
export const IDENTITY_STAFF_INVITE_INVALID = 'identity.staff_invite_invalid' as const;

export const staffInvitationInputSchema = z.object({ token: inviteToken }).strict();
export const staffInvitationSchema = z
  .object({ email, displayName, expiresAt: iso, state: z.literal('open') })
  .strict()
  .or(z.object({ state: z.literal('invalid'), code: z.literal(IDENTITY_STAFF_INVITE_INVALID) }).strict());
export type StaffInvitation = z.infer<typeof staffInvitationSchema>;

export const staffAcceptInputSchema = z
  .object({ token: inviteToken, password: z.string().min(1).max(256), deviceKey: z.string().min(16).max(128).optional() })
  .strict();
export const staffAcceptResultSchema = z.object({ staff: staffEntrySchema }).strict();

export const staffInviteResultSchema = z
  .object({ staff: staffEntrySchema, mailed: z.boolean(), approverId: z.string(), auditId: z.string() })
  .strict();
export type StaffAcceptResult = z.infer<typeof staffAcceptResultSchema>;

export const staffAccessPermissionSchema = z.discriminatedUnion('state', [
  z.object({ permission: staffPermissionSchema, state: z.literal('allowed'), sourceRoleIds: z.array(opaqueId).min(1) }).strict(),
  z
    .object({
      permission: staffPermissionSchema,
      state: z.literal('denied_explicit'),
      sourceRoleIds: z.array(opaqueId),
      deniedByRoleIds: z.array(opaqueId).min(1),
    })
    .strict(),
]);
export type StaffAccessPermission = z.infer<typeof staffAccessPermissionSchema>;

export const staffAccessInputSchema = staffIdInputSchema;

export const staffAccessSchema = z
  .object({
    staffId: opaqueId,
    status: staffStatusSchema,
    roles: z.array(staffRoleSchema),
    permissions: z.array(staffAccessPermissionSchema),
    asOf: iso,
  })
  .strict();
export type StaffAccess = z.infer<typeof staffAccessSchema>;

export const staffTestStatusSchema = z.object({ userId: z.string().min(1), role: z.enum(STAFF_TEST_ROLE_NAMES).nullable() }).strict();
export type StaffTestStatus = z.infer<typeof staffTestStatusSchema>;
