import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { postgresAvailable, type TestDatabase } from '@intafaced/db';
import type { DeveloperRole } from '@intafaced/contracts/api-keys';
import { createTestDatabase } from '../fixture-truncate.testkit.js';
import { acceptOrgInvite, addOrgMember, createOrg } from '../orgs/org-service.js';
import { revokeOrgKey, setDeveloperRole } from './developer-team.js';

const url = process.env.TEST_DATABASE_URL ?? 'postgres://intafaced_ops:intafaced_ops@localhost:5433/intafaced_test';
const drizzle = join(dirname(fileURLToPath(import.meta.url)), '../../drizzle');
const migrations = readdirSync(drizzle)
  .filter((file) => file.endsWith('.sql') && !file.endsWith('.down.sql'))
  .sort()
  .map((file) => readFileSync(join(drizzle, file), 'utf8'));
const PUBLISHED: readonly DeveloperRole[] = ['keys_admin', 'keys_read'];

if (!(await postgresAvailable(url))) {
  describe.skip('developer roles (Postgres unavailable)', () => {
    it('skipped', () => undefined);
  });
} else {
  const db: TestDatabase = await createTestDatabase({ service: 'identity', url, migrations });
  afterAll(() => db.drop());

  const person = async (): Promise<string> => {
    const id = randomUUID();
    const handle = `d${id.replaceAll('-', '').slice(0, 16)}`;
    await db.sql`INSERT INTO users (id, handle, email, password_hash)
      VALUES (${id}, ${handle}, ${`${handle}@example.com`}, 'test-password-hash')`;
    return id;
  };

  it('only the owner gives a developer role, and a member who may only read cannot revoke the organisation’s keys', async () => {
    const [owner, reader, manager] = [await person(), await person(), await person()];
    const { id: orgId } = await createOrg(db.sql, owner, 'TEST desk');
    for (const member of [reader, manager]) {
      await addOrgMember(db.sql, owner, orgId, member, 'trader');
      await acceptOrgInvite(db.sql, member, orgId);
    }
    const give = (actor: string, userId: string, role: DeveloperRole) =>
      setDeveloperRole(db.sql, actor, { orgId, userId, role, requestId: randomUUID() }, PUBLISHED);
    await give(owner, reader, 'keys_read');
    await give(owner, manager, 'keys_admin');
    for (const actor of [reader, manager]) {
      await expect(give(actor, reader, 'keys_admin')).rejects.toMatchObject({ code: 'identity.developer_role_denied' });
    }

    const keyId = randomUUID();
    await db.sql`INSERT INTO api_keys (id, user_id, org_id, name, key_hash, key_prefix, scopes)
      VALUES (${keyId}, ${owner}, ${orgId}, 'TEST key', ${`hash:${keyId}`}, 'fixture', ${['trade:read']})`;
    const revoked = async () => (await db.sql<Array<{ revoked: boolean }>>`SELECT revoked FROM api_keys WHERE id = ${keyId}`)[0]!.revoked;

    await expect(revokeOrgKey(db.sql, orgId, reader, keyId, null, PUBLISHED)).rejects.toMatchObject({
      code: 'identity.developer_role_read_only',
    });
    await expect(revokeOrgKey(db.sql, orgId, await person(), keyId, null, PUBLISHED)).rejects.toMatchObject({
      code: 'identity.developer_org_denied',
    });
    expect(await revoked()).toBe(false);

    await expect(revokeOrgKey(db.sql, orgId, manager, keyId, null, PUBLISHED)).resolves.toMatchObject({ changed: true });
    expect(await revoked()).toBe(true);
  });
}
