import { describe, expect, it } from 'vitest';
import { issueAccessToken, verifyAccessToken } from '@intafaced/auth';
import type { Context } from '@intafaced/contracts';
import { createOrgRouter } from './org-router.js';
import { createOrg } from './orgs/org-service.js';

const authConfig = {
  secret: 'an-identity-org-router-test-secret-long-enough',
  issuer: 'intafaced',
  audience: 'intafaced.api',
  accessTtlSeconds: 900,
};

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const C = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const ORG_A = '11111111-1111-4111-8111-111111111111';
const SESSION = '44444444-4444-4444-8444-444444444444';

async function ctx(userId: string, scopes: string[]): Promise<Context> {
  const { token } = await issueAccessToken(
    {
      userId,
      sessionId: SESSION,
      scopes,
      tier: 'none',
      mfa: true,
    },
    authConfig,
  );
  return {
    principal: await verifyAccessToken(token, authConfig),
    service: null,
    region: 'DE',
    requestId: 'req-org-1',
  };
}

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

function store(users: string[], orgs: OrgRow[], members: MemberRow[], invites: InviteRow[] = []) {
  const fn = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?').replace(/\s+/g, ' ').toLowerCase();
    if (text.includes('insert into organizations')) {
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
      members.push({
        org_id: String(values[0]),
        user_id: String(values[1]),
        role: String(values[2]),
      });
      return [];
    }
    if (text.includes('update organization_members')) {
      const grant = String(values[0]);
      const orgId = String(values[1]);
      const userId = String(values[2]);
      const row = members.find((m) => m.org_id === orgId && m.user_id === userId);
      if (row) row.role = grant;
      return [];
    }
    if (text.includes('from organizations')) {
      const id = values[0];
      return orgs.filter((o) => o.id === id).map((o) => ({ id: o.id }));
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
  return Object.assign(fn, { begin }) as Parameters<typeof createOrg>[0];
}

const codeOf = (err: unknown) => (err as { code?: string }).code;

describe('org router', () => {
  it('two distinct admins can offer a third admin seat and invitee accepts or declines through the router', async () => {
    const sql = store(
      [A, B, C],
      [{ id: ORG_A, name: 'A', created_by: A }],
      [
        { org_id: ORG_A, user_id: A, role: 'admin' },
        { org_id: ORG_A, user_id: B, role: 'admin' },
      ],
    );
    const r = createOrgRouter(sql);
    const owner = r.createCaller(await ctx(A, ['identity:write']));
    const invitee = r.createCaller(await ctx(C, ['identity:read', 'identity:write']));
    await expect(owner.addOrgMember({ orgId: ORG_A, memberId: C, role: 'admin', secondApproverId: B })).resolves.toEqual({
      orgId: ORG_A,
      userId: C,
      role: 'admin',
      status: 'pending',
    });
    const dup = await owner.addOrgMember({ orgId: ORG_A, memberId: C, role: 'trader' }).catch((e: unknown) => e);
    expect(codeOf(dup)).toBe('CONFLICT');
    await expect(invitee.declineOrgInvite({ orgId: ORG_A })).resolves.toEqual({ orgId: ORG_A, userId: C, declined: true });
    const missing = await invitee.acceptOrgInvite({ orgId: ORG_A }).catch((e: unknown) => e);
    expect(codeOf(missing)).toBe('NOT_FOUND');

    await expect(owner.addOrgMember({ orgId: ORG_A, memberId: C, role: 'admin', secondApproverId: B })).resolves.toEqual({
      orgId: ORG_A,
      userId: C,
      role: 'admin',
      status: 'pending',
    });
    await expect(invitee.acceptOrgInvite({ orgId: ORG_A })).resolves.toEqual({
      orgId: ORG_A,
      userId: C,
      role: 'admin',
    });
  });
});
