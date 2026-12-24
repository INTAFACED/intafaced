import type { Sql } from 'postgres';
import { transaction, type Queryable } from '@intafaced/db';
import { OrgError, requireActorId, requireMemberId, requireOrgId, requireOrgRole, type OrgRole } from './org-service.js';

export type OrgSummary = { readonly id: string; readonly name: string; readonly role: OrgRole; readonly createdAt: string };
export class OrgAdminError extends Error {
  constructor(
    message: string,
    readonly code: 'org.last_admin',
  ) {
    super(message);
    this.name = 'OrgAdminError';
  }
}

export async function listOrgs(sql: Sql, actorUserId: string | null | undefined): Promise<{ orgs: OrgSummary[] }> {
  const actor = requireActorId(actorUserId);
  const rows = await sql<Array<{ id: string; name: string; role: string; created_at: Date }>>`
    SELECT o.id, o.name, m.role, o.created_at
    FROM organization_members m JOIN organizations o ON o.id = m.org_id
    WHERE m.user_id = ${actor}
    ORDER BY o.created_at, o.id
  `;
  return { orgs: rows.map((r) => ({ id: r.id, name: r.name, role: requireOrgRole(r.role), createdAt: r.created_at.toISOString() })) };
}

async function lockedSeat(tx: Queryable, actor: string, org: string): Promise<{ name: string; role: OrgRole }> {
  const [row] = await tx<Array<{ name: string }>>`SELECT name FROM organizations WHERE id = ${org} FOR UPDATE`;
  if (!row) throw new OrgError('Organization not found', 'org.not_found');
  const [seat] = await tx<Array<{ role: string }>>`SELECT role FROM organization_members WHERE org_id = ${org} AND user_id = ${actor}`;
  if (!seat) throw new OrgError('Not a member of this organization', 'org.membership_denied');
  return { name: row.name, role: requireOrgRole(seat.role) };
}

export async function removeOrgMember(
  sql: Sql,
  actorUserId: string | null | undefined,
  orgId: string | null | undefined,
  memberId: string | null | undefined,
): Promise<{ orgId: string; userId: string; removed: true }> {
  const actor = requireActorId(actorUserId);
  const org = requireOrgId(orgId);
  const member = requireMemberId(memberId);
  return transaction(sql, async (tx) => {
    const seat = await lockedSeat(tx, actor, org);
    if (member !== actor && seat.role !== 'admin') throw new OrgError('Only an admin can remove a member', 'org.not_admin');
    const [target] = await tx<Array<{ role: string }>>`SELECT role FROM organization_members WHERE org_id = ${org} AND user_id = ${member}`;
    if (!target) throw new OrgError('Member not found', 'org.member_not_found');
    if (requireOrgRole(target.role) === 'admin') {
      const admins = await tx<Array<{ user_id: string }>>`
        SELECT user_id FROM organization_members WHERE org_id = ${org} AND role = 'admin' ORDER BY user_id FOR UPDATE`;
      if (admins.length <= 1) throw new OrgAdminError('An organization must keep at least one admin', 'org.last_admin');
    }
    await tx`DELETE FROM organization_members WHERE org_id = ${org} AND user_id = ${member}`;
    await tx`DELETE FROM org_developer_roles WHERE org_id = ${org} AND user_id = ${member}`;
    await tx`
      INSERT INTO organization_history (org_id, actor_id, kind, subject_id, before)
      VALUES (${org}, ${actor}, 'member_removed', ${member}, ${target.role})
    `;
    return { orgId: org, userId: member, removed: true as const };
  });
}
