import { z } from 'zod';
import {
  BUILTIN_STAFF_ROLE_NAMES,
  STAFF_AREAS,
  STAFF_PERMISSIONS,
  isStaffPermission,
  type StaffPermission,
} from '@intafaced/auth/staff-permissions';
import { STAFF_TEST_ROLE_NAMES } from '@intafaced/auth/staff-test-roster';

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

export const staffPermissionSchema = z.custom<StaffPermission>((value) => isStaffPermission(value), {
  message: 'a staff permission staff:<area>:<verb>:<env> from the catalogue',
});

const permissionList = z
  .array(staffPermissionSchema)
  .max(STAFF_PERMISSIONS.length)
  .refine((list) => new Set(list).size === list.length, 'a permission is listed twice');

const isBuiltinName = (name: string): boolean => (BUILTIN_STAFF_ROLE_NAMES as readonly string[]).includes(name.trim().toLowerCase());

export const staffApprovalRefSchema = z.object({ approvalId: opaqueId, operationId: opaqueId, payloadHash }).strict();

export const STAFF_STATUSES = ['invited', 'active', 'disabled'] as const;
export const staffStatusSchema = z.enum(STAFF_STATUSES);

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

export const staffListSchema = z.object({ staff: z.array(staffEntrySchema), nextCursor: opaqueId.nullable(), asOf: iso }).strict();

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

export const staffRemoveInputSchema = staffDisableInputSchema;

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

const staffRoleAssignFields = z.object({ requestId, staffId: opaqueId, roleId: opaqueId, expectedVersion: version }).strict();
export const staffRoleAssignInputSchema = staffRoleAssignFields.extend({ approval: staffApprovalRefSchema }).strict();

export const staffRoleUnassignInputSchema = staffRoleAssignInputSchema;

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

export const staffTestStatusSchema = z.object({ userId: z.string().min(1), role: z.enum(STAFF_TEST_ROLE_NAMES).nullable() }).strict();
