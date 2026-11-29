import { describe, expect, it } from 'vitest';
import type { Sql } from 'postgres';
import { addOrgMember, grantOrgRole, requireAnotherAdmin } from './org-service.js';

const ORG = '11111111-1111-4111-8111-111111111111';
const ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TARGET = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

/** Simulates Postgres `uuid` columns: case-insensitive WHERE equality, canonical lowercase SELECT values. */
function makePgUuidOrgSql(initialMembers: Array<{ org_id: string; user_id: string; role: string }>) {
  const users = new Set([ADMIN, TARGET]);
  const members = initialMembers.map((m) => ({
    org_id: m.org_id.toLowerCase(),
    user_id: m.user_id.toLowerCase(),
    role: m.role,
  }));

  const exec = async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join('?').replace(/\s+/g, ' ').trim().toLowerCase();
    const norm = (v: unknown) => String(v).toLowerCase();

    if (q.startsWith('select id from organizations where id =')) {
      const id = norm(values[0]);
      return id === ORG ? [{ id }] : [];
    }
    if (q.startsWith('select id from users where id =')) {
      const id = norm(values[0]);
      return users.has(id) ? [{ id }] : [];
    }
    if (q.startsWith("select user_id from organization_members where org_id = ? and role = 'admin'")) {
      const orgId = norm(values[0]);
      return members.filter((m) => m.org_id === orgId && m.role === 'admin').map((m) => ({ user_id: m.user_id }));
    }
    if (q.startsWith('select role from organization_members where org_id = ? and user_id = ?')) {
      const [orgId, userId] = [norm(values[0]), norm(values[1])];
      const hit = members.find((m) => m.org_id === orgId && m.user_id === userId);
      return hit ? [{ role: hit.role }] : [];
    }
    if (q.startsWith('select user_id, role from organization_members where org_id = ? and user_id = ?')) {
      const [orgId, userId] = [norm(values[0]), norm(values[1])];
      const hit = members.find((m) => m.org_id === orgId && m.user_id === userId);
      return hit ? [{ user_id: hit.user_id, role: hit.role }] : [];
    }
    if (q.startsWith('select user_id from organization_members where org_id = ? and user_id = ?')) {
      const [orgId, userId] = [norm(values[0]), norm(values[1])];
      const hit = members.find((m) => m.org_id === orgId && m.user_id === userId);
      return hit ? [{ user_id: hit.user_id }] : [];
    }
    if (q.startsWith('insert into organization_members')) {
      members.push({ org_id: norm(values[0]), user_id: norm(values[1]), role: String(values[2]) });
      return [];
    }
    if (q.startsWith('update organization_members set role =')) {
      const [role, orgId, userId] = [String(values[0]), norm(values[1]), norm(values[2])];
      const hit = members.find((m) => m.org_id === orgId && m.user_id === userId);
      if (hit) hit.role = role;
      return [];
    }
    throw new Error(`unexpected query: ${q}`);
  };

  // One stand-in for both the connection and its transaction handle.
  const fake: unknown = Object.assign(exec, {
    begin: async (_isolation: string, fn: (tx: Sql) => Promise<unknown>) => fn(sql),
  });
  const sql = fake as Sql;
  return { sql, members };
}

describe('org-service UUID case-normalization invariants', () => {
  it('refuses single-admin self-approval when secondApproverId is the actor UUID in uppercase', async () => {
    const { sql } = makePgUuidOrgSql([{ org_id: ORG, user_id: ADMIN, role: 'admin' }]);
    await expect(addOrgMember(sql, ADMIN, ORG, TARGET, 'admin', ADMIN.toUpperCase())).rejects.toMatchObject({
      code: 'org.self_approval',
    });
  });

  it('refuses demoting the sole admin when memberId is passed in uppercase', async () => {
    const { sql, members } = makePgUuidOrgSql([{ org_id: ORG, user_id: ADMIN, role: 'admin' }]);
    await expect(grantOrgRole(sql, ADMIN, ORG, ADMIN.toUpperCase(), 'trader')).rejects.toMatchObject({
      code: 'org.last_admin',
    });
    expect(members.filter((m) => m.role === 'admin')).toHaveLength(1);
    expect(() => requireAnotherAdmin([ADMIN], ADMIN.toUpperCase())).toThrow(/at least one admin/);
  });
});
