import { describe, expect, it } from 'vitest';
import { assertOrgRisk, createOrg, grantOrgRole } from './org-service.js';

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
