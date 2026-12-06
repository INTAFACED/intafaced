import { describe, expect, it } from 'vitest';
import {
  acceptOrgInvite,
  addOrgMember,
  assertOrgActor,
  assertOrgPlace,
  assertOrgRisk,
  createOrg,
  declineOrgInvite,
  grantOrgRole,
  listOrgInvites,
  requireMemberId,
  requireOrgId,
  requireOrgRole,
} from './org-service.js';

type OrgRow = { id: string; name: string; created_by: string };
type MemberRow = { org_id: string; user_id: string; role: string };
type InviteRow = {
  org_id: string;
  user_id: string;
  role: string;
  invited_by: string;
  second_approver_id: string | null;
  created_at: Date;
};

function store(users: string[], orgs: OrgRow[], members: MemberRow[], options: { failMemberInsert?: boolean; invites?: InviteRow[] } = {}) {
  let writes = 0;
  const invites: InviteRow[] = options.invites ? [...options.invites] : [];
  const fn = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?').replace(/\s+/g, ' ').toLowerCase();
    if (text.includes('insert into organizations')) {
      writes += 1;
      const id = String(values[0]);
      const name = String(values[1]);
      const createdBy = String(values[2]);
      const row = { id, name, created_by: createdBy };
      orgs.push(row);
      return [row];
    }
    if (text.includes('insert into organization_member_invites')) {
      const orgId = String(values[0]);
      const userId = String(values[1]);
      const role = String(values[2]);
      const invitedBy = String(values[3]);
      const secondApproverId = values[4] === null || values[4] === undefined ? null : String(values[4]);
      if (invites.some((i) => i.org_id === orgId && i.user_id === userId)) return [];
      writes += 1;
      invites.push({
        org_id: orgId,
        user_id: userId,
        role,
        invited_by: invitedBy,
        second_approver_id: secondApproverId,
        created_at: new Date('2026-12-03T16:00:00.000Z'),
      });
      return [{ org_id: orgId }];
    }
    if (text.includes('delete from organization_member_invites')) {
      const orgId = String(values[0]);
      const userId = String(values[1]);
      const idx = invites.findIndex((i) => i.org_id === orgId && i.user_id === userId);
      if (idx === -1) return [];
      writes += 1;
      invites.splice(idx, 1);
      return [{ user_id: userId }];
    }
    if (text.includes('from organization_member_invites i') && text.includes('join organizations o')) {
      const userId = String(values[0]);
      return invites
        .filter((i) => i.user_id === userId)
        .map((i) => ({
          org_id: i.org_id,
          org_name: orgs.find((o) => o.id === i.org_id)?.name ?? '',
          role: i.role,
          invited_by: i.invited_by,
          created_at: i.created_at,
        }));
    }
    if (text.includes('from organization_member_invites')) {
      const orgId = String(values[0]);
      const userId = String(values[1]);
      return invites
        .filter((i) => i.org_id === orgId && i.user_id === userId)
        .map((i) => ({ role: i.role, invited_by: i.invited_by, second_approver_id: i.second_approver_id }));
    }
    if (text.includes('insert into organization_members')) {
      if (options.failMemberInsert) {
        throw new Error('simulated creator membership insert failure');
      }
      writes += 1;
      members.push({
        org_id: String(values[0]),
        user_id: String(values[1]),
        role: String(values[2]),
      });
      return [];
    }
    if (text.includes('update organization_members')) {
      writes += 1;
      const grant = String(values[0]);
      const orgId = String(values[1]);
      const userId = String(values[2]);
      const row = members.find((m) => m.org_id === orgId && m.user_id === userId);
      if (row) row.role = grant;
      return [];
    }
    if (text.includes('from organizations')) {
      const id = values[0];
      return orgs.filter((o) => o.id === id).map((o) => ({ id: o.id, name: o.name, created_by: o.created_by }));
    }
    if (text.includes("from organization_members where org_id = ? and role = 'admin'")) {
      const orgId = values[0];
      return members.filter((m) => m.org_id === orgId && m.role === 'admin').map((m) => ({ user_id: m.user_id }));
    }
    if (text.includes('from organization_members') && text.includes('role')) {
      const orgId = values[0];
      const userId = values[1];
      return members.filter((m) => m.org_id === orgId && m.user_id === userId).map((m) => ({ role: m.role }));
    }
    if (text.includes('from organization_members')) {
      const orgId = values[0];
      const userId = values[1];
      return members.filter((m) => m.org_id === orgId && m.user_id === userId).map((m) => ({ user_id: m.user_id }));
    }
    if (text.includes('from users')) {
      const id = values[0];
      return users.filter((u) => u === id).map((u) => ({ id: u }));
    }
    throw new Error(`unexpected sql: ${text}`);
  };
  const begin = async <T>(modeOrCb: string | ((tx: typeof fn) => Promise<T>), maybeCb?: (tx: typeof fn) => Promise<T>): Promise<T> => {
    const cb = typeof modeOrCb === 'function' ? modeOrCb : maybeCb!;
    const orgsSnapshot = orgs.map((o) => ({ ...o }));
    const membersSnapshot = members.map((m) => ({ ...m }));
    const invitesSnapshot = invites.map((i) => ({ ...i }));
    try {
      return await cb(fn);
    } catch (err) {
      orgs.splice(0, orgs.length, ...orgsSnapshot);
      members.splice(0, members.length, ...membersSnapshot);
      invites.splice(0, invites.length, ...invitesSnapshot);
      throw err;
    }
  };
  return Object.assign(fn, {
    begin,
    get writes() {
      return writes;
    },
    orgs,
    members,
    invites,
  }) as Parameters<typeof createOrg>[0] & { writes: number; orgs: OrgRow[]; members: MemberRow[]; invites: InviteRow[] };
}

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const D = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';

describe('createOrg', () => {
  it('creates an org and seats the actor as admin', async () => {
    const sql = store([A], [], []);
    const out = await createOrg(sql, A, ' Desk Alpha ');
    expect(out.name).toBe('Desk Alpha');
    expect(out.createdBy).toBe(A);
    expect(sql.members).toEqual([{ org_id: out.id, user_id: A, role: 'admin' }]);
  });

  it('refuses a missing actor and does not write', async () => {
    const sql = store([A], [], []);
    await expect(createOrg(sql, undefined, 'Desk')).rejects.toMatchObject({ code: 'org.actor_id_required' });
    await expect(createOrg(sql, '   ', 'Desk')).rejects.toMatchObject({ code: 'org.actor_id_required' });
    expect(sql.writes).toBe(0);
  });

  it('rolls back organization creation if creator membership fails', async () => {
    const sql = store([A], [], [], { failMemberInsert: true });
    await expect(createOrg(sql, A, 'Desk Rollback')).rejects.toThrow(/creator membership insert failure/);
    expect(sql.orgs).toHaveLength(0);
    expect(sql.members).toHaveLength(0);
  });
});

describe('addOrgMember', () => {
  it('lets an admin offer a trader seat as pending without seating until accepted', async () => {
    const sql = store([A, C], [{ id: ORG_A, name: 'A', created_by: A }], [{ org_id: ORG_A, user_id: A, role: 'admin' }]);
    await expect(addOrgMember(sql, A, ORG_A, C, 'trader')).resolves.toEqual({
      orgId: ORG_A,
      userId: C,
      role: 'trader',
      status: 'pending',
    });
    expect(sql.members.some((m) => m.user_id === C)).toBe(false);
    expect(sql.invites.some((i) => i.user_id === C && i.org_id === ORG_A && i.role === 'trader')).toBe(true);
    await expect(acceptOrgInvite(sql, C, ORG_A)).resolves.toEqual({
      orgId: ORG_A,
      userId: C,
      role: 'trader',
    });
    expect(sql.members.some((m) => m.user_id === C && m.org_id === ORG_A && m.role === 'trader')).toBe(true);
    expect(sql.invites).toHaveLength(0);
  });

  it('lets an admin offer an auditor seat as pending', async () => {
    const sql = store([A, C], [{ id: ORG_A, name: 'A', created_by: A }], [{ org_id: ORG_A, user_id: A, role: 'admin' }]);
    await expect(addOrgMember(sql, A, ORG_A, C, 'auditor')).resolves.toEqual({
      orgId: ORG_A,
      userId: C,
      role: 'auditor',
      status: 'pending',
    });
  });

  it('lets an admin offer a risk-manager seat as pending', async () => {
    const sql = store([A, C], [{ id: ORG_A, name: 'A', created_by: A }], [{ org_id: ORG_A, user_id: A, role: 'admin' }]);
    await expect(addOrgMember(sql, A, ORG_A, C, 'risk-manager')).resolves.toEqual({
      orgId: ORG_A,
      userId: C,
      role: 'risk-manager',
      status: 'pending',
    });
  });

  it('refuses a duplicate pending invitation without overwriting the role', async () => {
    const sql = store([A, C], [{ id: ORG_A, name: 'A', created_by: A }], [{ org_id: ORG_A, user_id: A, role: 'admin' }]);
    await addOrgMember(sql, A, ORG_A, C, 'auditor');
    await expect(addOrgMember(sql, A, ORG_A, C, 'trader')).rejects.toMatchObject({ code: 'org.invite_pending' });
    expect(sql.invites.find((i) => i.user_id === C)?.role).toBe('auditor');
  });

  it('lists and declines pending invitations for invitee and admin, refusing non-admin cancel', async () => {
    const sql = store(
      [A, B, C],
      [{ id: ORG_A, name: 'Desk A', created_by: A }],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_A, user_id: B, role: 'trader' },
      ],
    );
    await addOrgMember(sql, A, ORG_A, C, 'trader');
    expect((await listOrgInvites(sql, C)).invites).toMatchObject([{ orgId: ORG_A, orgName: 'Desk A', role: 'trader', invitedBy: A }]);
    await expect(declineOrgInvite(sql, B, { orgId: ORG_A, memberId: C })).rejects.toMatchObject({ code: 'org.not_admin' });
    await expect(declineOrgInvite(sql, C, { orgId: ORG_A })).resolves.toEqual({ orgId: ORG_A, userId: C, declined: true });
    expect((await listOrgInvites(sql, C)).invites).toEqual([]);
    await expect(acceptOrgInvite(sql, C, ORG_A)).rejects.toMatchObject({ code: 'org.invite_not_found' });
  });

  it('refuses a trader adding a member and does not write', async () => {
    const sql = store(
      [A, B, C],
      [{ id: ORG_A, name: 'A', created_by: A }],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_A, user_id: B, role: 'trader' },
      ],
    );
    const before = sql.writes;
    await expect(addOrgMember(sql, B, ORG_A, C, 'trader')).rejects.toMatchObject({ code: 'org.not_admin' });
    expect(sql.writes).toBe(before);
    expect(sql.members.filter((m) => m.user_id === C)).toHaveLength(0);
  });

  it('refuses a risk-manager adding a member and does not write', async () => {
    const sql = store(
      [A, B, C],
      [{ id: ORG_A, name: 'A', created_by: A }],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_A, user_id: B, role: 'risk-manager' },
      ],
    );
    const before = sql.writes;
    await expect(addOrgMember(sql, B, ORG_A, C, 'trader')).rejects.toMatchObject({ code: 'org.not_admin' });
    expect(sql.writes).toBe(before);
    expect(sql.members.filter((m) => m.user_id === C)).toHaveLength(0);
  });

  it('refuses a single admin adding a second admin (four-eyes) and does not write', async () => {
    const sql = store([A, C], [{ id: ORG_A, name: 'A', created_by: A }], [{ org_id: ORG_A, user_id: A, role: 'admin' }]);
    await expect(addOrgMember(sql, A, ORG_A, C, 'admin')).rejects.toMatchObject({
      code: 'org.second_approver_required',
    });
    await expect(addOrgMember(sql, A, ORG_A, C, 'admin', '  ')).rejects.toMatchObject({
      code: 'org.second_approver_required',
    });
    await expect(addOrgMember(sql, A, ORG_A, C, 'admin', A)).rejects.toMatchObject({ code: 'org.self_approval' });
    expect(sql.members.filter((m) => m.user_id === C)).toHaveLength(0);
    expect(sql.writes).toBe(0);
  });

  it('refuses a trader as the second admin approver and does not write', async () => {
    const sql = store(
      [A, B, C],
      [{ id: ORG_A, name: 'A', created_by: A }],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_A, user_id: B, role: 'trader' },
      ],
    );
    await expect(addOrgMember(sql, A, ORG_A, C, 'admin', B)).rejects.toMatchObject({
      code: 'org.second_approver_not_admin',
    });
    expect(sql.members.filter((m) => m.user_id === C)).toHaveLength(0);
  });

  it('lets two distinct admins offer a third admin seat and seats on acceptance', async () => {
    const sql = store(
      [A, B, C],
      [{ id: ORG_A, name: 'A', created_by: A }],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_A, user_id: B, role: 'admin' },
      ],
    );
    await expect(addOrgMember(sql, A, ORG_A, C, 'admin', B)).resolves.toEqual({
      orgId: ORG_A,
      userId: C,
      role: 'admin',
      status: 'pending',
    });
    expect(sql.members.some((m) => m.user_id === C)).toBe(false);
    await expect(acceptOrgInvite(sql, C, ORG_A)).resolves.toEqual({
      orgId: ORG_A,
      userId: C,
      role: 'admin',
    });
    expect(sql.members.some((m) => m.user_id === C && m.role === 'admin')).toBe(true);
  });

  it('refuses an auditor adding a member and does not write', async () => {
    const sql = store(
      [A, B, C],
      [{ id: ORG_A, name: 'A', created_by: A }],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_A, user_id: B, role: 'auditor' },
      ],
    );
    await expect(addOrgMember(sql, B, ORG_A, C, 'trader')).rejects.toMatchObject({ code: 'org.not_admin' });
    expect(sql.members.filter((m) => m.user_id === C)).toHaveLength(0);
  });

  it('refuses a missing role and does not write', async () => {
    const sql = store([A, C], [{ id: ORG_A, name: 'A', created_by: A }], [{ org_id: ORG_A, user_id: A, role: 'admin' }]);
    await expect(addOrgMember(sql, A, ORG_A, C, undefined)).rejects.toMatchObject({ code: 'org.role_required' });
    await expect(addOrgMember(sql, A, ORG_A, C, '  ')).rejects.toMatchObject({ code: 'org.role_required' });
    expect(() => requireOrgRole(null)).toThrow(/org role is required/);
    expect(sql.writes).toBe(0);
  });

  it('refuses an unknown role and does not write', async () => {
    const sql = store([A, C], [{ id: ORG_A, name: 'A', created_by: A }], [{ org_id: ORG_A, user_id: A, role: 'admin' }]);
    await expect(addOrgMember(sql, A, ORG_A, C, 'owner')).rejects.toMatchObject({ code: 'org.role_invalid' });
    await expect(addOrgMember(sql, A, ORG_A, C, 'member')).rejects.toMatchObject({ code: 'org.role_invalid' });
    expect(sql.writes).toBe(0);
  });

  it('refuses missing orgId or memberId and does not write', async () => {
    const sql = store([A, C], [{ id: ORG_A, name: 'A', created_by: A }], [{ org_id: ORG_A, user_id: A, role: 'admin' }]);
    await expect(addOrgMember(sql, A, undefined, C, 'trader')).rejects.toMatchObject({ code: 'org.id_required' });
    await expect(addOrgMember(sql, A, '', C, 'trader')).rejects.toMatchObject({ code: 'org.id_required' });
    await expect(addOrgMember(sql, A, ORG_A, undefined, 'trader')).rejects.toMatchObject({ code: 'org.member_id_required' });
    await expect(addOrgMember(sql, A, ORG_A, '  ', 'trader')).rejects.toMatchObject({ code: 'org.member_id_required' });
    expect(() => requireOrgId(null)).toThrow(/orgId is required/);
    expect(() => requireMemberId(null)).toThrow(/memberId is required/);
    expect(sql.writes).toBe(0);
  });

  it('refuses a member of another org adding here', async () => {
    const sql = store(
      [A, B, C],
      [
        { id: ORG_A, name: 'A', created_by: A },
        { id: ORG_B, name: 'B', created_by: B },
      ],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_B, user_id: B, role: 'admin' },
      ],
    );
    await expect(addOrgMember(sql, B, ORG_A, C, 'trader')).rejects.toMatchObject({ code: 'org.membership_denied' });
    expect(sql.writes).toBe(0);
    expect(sql.members.filter((m) => m.user_id === C)).toHaveLength(0);
  });
});

describe('assertOrgActor', () => {
  it('a trader of A cannot act as B', async () => {
    const sql = store(
      [A, B, C],
      [
        { id: ORG_A, name: 'A', created_by: A },
        { id: ORG_B, name: 'B', created_by: B },
      ],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_A, user_id: C, role: 'trader' },
        { org_id: ORG_B, user_id: B, role: 'admin' },
      ],
    );
    await expect(assertOrgActor(sql, C, ORG_A)).resolves.toEqual({ orgId: ORG_A, userId: C, role: 'trader' });
    await expect(assertOrgActor(sql, C, ORG_B)).rejects.toMatchObject({ code: 'org.membership_denied' });
    await expect(assertOrgActor(sql, C, undefined)).rejects.toMatchObject({ code: 'org.id_required' });
  });

  it('refuses a missing seat role', async () => {
    const sql = store([A], [{ id: ORG_A, name: 'A', created_by: A }], [{ org_id: ORG_A, user_id: A, role: '' }]);
    await expect(assertOrgActor(sql, A, ORG_A)).rejects.toMatchObject({ code: 'org.role_required' });
  });
});

describe('assertOrgPlace', () => {
  it('lets admin and trader place; auditor cannot; missing role refuses', async () => {
    const sql = store(
      [A, B, C, D],
      [{ id: ORG_A, name: 'A', created_by: A }],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_A, user_id: B, role: 'trader' },
        { org_id: ORG_A, user_id: C, role: 'auditor' },
        { org_id: ORG_A, user_id: D, role: '' },
      ],
    );
    await expect(assertOrgPlace(sql, A, ORG_A)).resolves.toEqual({ orgId: ORG_A, userId: A, role: 'admin' });
    await expect(assertOrgPlace(sql, B, ORG_A)).resolves.toEqual({ orgId: ORG_A, userId: B, role: 'trader' });
    await expect(assertOrgPlace(sql, C, ORG_A)).rejects.toMatchObject({ code: 'org.place_denied' });
    await expect(assertOrgPlace(sql, D, ORG_A)).rejects.toMatchObject({ code: 'org.role_required' });
  });

  it('a trader of A cannot place as B', async () => {
    const sql = store(
      [A, B, C],
      [
        { id: ORG_A, name: 'A', created_by: A },
        { id: ORG_B, name: 'B', created_by: B },
      ],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_A, user_id: C, role: 'trader' },
        { org_id: ORG_B, user_id: B, role: 'admin' },
      ],
    );
    await expect(assertOrgPlace(sql, C, ORG_B)).rejects.toMatchObject({ code: 'org.membership_denied' });
  });

  it('refuses a risk-manager placing', async () => {
    const sql = store(
      [A, B],
      [{ id: ORG_A, name: 'A', created_by: A }],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_A, user_id: B, role: 'risk-manager' },
      ],
    );
    await expect(assertOrgPlace(sql, B, ORG_A)).rejects.toMatchObject({ code: 'org.place_denied' });
  });
});

describe('assertOrgRisk', () => {
  it('lets admin and risk-manager see risk; trader and auditor cannot', async () => {
    const sql = store(
      [A, B, C, D],
      [{ id: ORG_A, name: 'A', created_by: A }],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_A, user_id: B, role: 'risk-manager' },
        { org_id: ORG_A, user_id: C, role: 'trader' },
        { org_id: ORG_A, user_id: D, role: 'auditor' },
      ],
    );
    await expect(assertOrgRisk(sql, A, ORG_A)).resolves.toEqual({ orgId: ORG_A, userId: A, role: 'admin' });
    await expect(assertOrgRisk(sql, B, ORG_A)).resolves.toEqual({ orgId: ORG_A, userId: B, role: 'risk-manager' });
    await expect(assertOrgRisk(sql, C, ORG_A)).rejects.toMatchObject({ code: 'org.risk_denied' });
    await expect(assertOrgRisk(sql, D, ORG_A)).rejects.toMatchObject({ code: 'org.risk_denied' });
  });
});

describe('grantOrgRole', () => {
  it('refuses granting admin without a second distinct admin and does not write', async () => {
    const sql = store(
      [A, C],
      [{ id: ORG_A, name: 'A', created_by: A }],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_A, user_id: C, role: 'trader' },
      ],
    );
    const before = sql.writes;
    await expect(grantOrgRole(sql, A, ORG_A, C, 'admin')).rejects.toMatchObject({
      code: 'org.second_approver_required',
    });
    await expect(grantOrgRole(sql, A, ORG_A, C, 'admin', A)).rejects.toMatchObject({ code: 'org.self_approval' });
    expect(sql.writes).toBe(before);
    expect(sql.members.find((m) => m.user_id === C)?.role).toBe('trader');
  });

  it('lets two distinct admins grant admin to an existing trader', async () => {
    const sql = store(
      [A, B, C],
      [{ id: ORG_A, name: 'A', created_by: A }],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_A, user_id: B, role: 'admin' },
        { org_id: ORG_A, user_id: C, role: 'trader' },
      ],
    );
    await expect(grantOrgRole(sql, A, ORG_A, C, 'admin', B)).resolves.toEqual({
      orgId: ORG_A,
      userId: C,
      role: 'admin',
    });
    expect(sql.members.find((m) => m.user_id === C)?.role).toBe('admin');
  });

  it('lets an admin grant risk-manager without four-eyes', async () => {
    const sql = store(
      [A, C],
      [{ id: ORG_A, name: 'A', created_by: A }],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_A, user_id: C, role: 'trader' },
      ],
    );
    await expect(grantOrgRole(sql, A, ORG_A, C, 'risk-manager')).resolves.toEqual({
      orgId: ORG_A,
      userId: C,
      role: 'risk-manager',
    });
  });

  it('refuses a risk-manager granting a role', async () => {
    const sql = store(
      [A, B, C],
      [{ id: ORG_A, name: 'A', created_by: A }],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_A, user_id: B, role: 'risk-manager' },
        { org_id: ORG_A, user_id: C, role: 'trader' },
      ],
    );
    await expect(grantOrgRole(sql, B, ORG_A, C, 'auditor')).rejects.toMatchObject({ code: 'org.not_admin' });
  });
});
