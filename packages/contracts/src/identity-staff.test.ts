import * as auth from '@intafaced/auth/staff-permissions';
import { describe, expect, it } from 'vitest';
import {
  readStaffInvite,
  staffChangeApprovalSubject,
  staffDisableInputSchema,
  staffInviteInputSchema,
  staffRemoveInputSchema,
  staffRoleAssignInputSchema,
  staffRoleDefineInputSchema,
  staffRoleUnassignInputSchema,
  type IdentityStaffActionType,
  type StaffChangeApprovalSubject,
} from './identity-staff.js';

const perms = (...list: auth.StaffPermission[]): auth.StaffPermission[] => list;
const anySubject = staffChangeApprovalSubject as (action: IdentityStaffActionType, input: unknown) => StaffChangeApprovalSubject;
const HASH = `sha256:${'a'.repeat(64)}`;
const approval = { approvalId: 'appr-1', operationId: 'op-1', payloadHash: HASH };

const invite = { requestId: 'invite:ada@example.test', email: 'ada@example.test', displayName: 'Ada Example', roleIds: [], approval };

describe('invite', () => {
  it('refuses an open link', () => {
    for (const raw of [
      { ...invite, openLink: true },
      { ...invite, link: 'https://example.test/join' },
      { requestId: invite.requestId, roleIds: ['role-1'], approval },
      { ...invite, email: '' },
      { ...invite, displayName: '   ' },
    ]) {
      expect(readStaffInvite(raw)).toEqual({ ok: false, code: 'identity.staff_invite_open_link_refused' });
    }
  });
});

describe('every privileged change carries an approval reference', () => {
  const disable = { requestId: 'disable:staff-1:3', staffId: 'staff-1', reason: 'Left the team', expectedVersion: '3', approval };
  const assign = { requestId: 'assign:staff-1:role-1:3', staffId: 'staff-1', roleId: 'role-1', expectedVersion: '3', approval };
  const define = {
    requestId: 'define:ops-read',
    name: 'Ops read',
    allow: perms('staff:accounts:read:production'),
    deny: perms(),
    approval,
  };

  it('gives raw and parsed input the same subject, for every action', () => {
    const rawCases = [
      ['identity.staff.invite', { ...invite, email: '  Ada@Example.TEST ', displayName: ' Ada Example ', roleIds: ['b', 'a'] }],
      ['identity.staff.disable', { ...disable, reason: '  Left the team  ' }],
      ['identity.staff.remove', { ...disable, staffId: ' staff-1 ' }],
      ['identity.roles.define', { ...define, name: '  Ops read ', allow: ['staff:cards:read:local', 'staff:accounts:read:local'] }],
      ['identity.roles.assign', { ...assign, roleId: ' role-1 ' }],
      ['identity.roles.unassign', assign],
    ] as const;
    const schemas = {
      'identity.staff.invite': staffInviteInputSchema,
      'identity.staff.disable': staffDisableInputSchema,
      'identity.staff.remove': staffRemoveInputSchema,
      'identity.roles.define': staffRoleDefineInputSchema,
      'identity.roles.assign': staffRoleAssignInputSchema,
      'identity.roles.unassign': staffRoleUnassignInputSchema,
    } as const;
    for (const [action, raw] of rawCases) {
      const parsed = schemas[action].parse(raw);
      expect(anySubject(action, raw), action).toEqual(anySubject(action, parsed));
    }
    expect(anySubject('identity.staff.invite', rawCases[0][1]).targetId).toBe('invite:ada@example.test');
  });
});
