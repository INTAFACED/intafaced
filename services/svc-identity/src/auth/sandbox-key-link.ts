import type { Queryable } from '@intafaced/db';

export async function linkSandboxKey(sql: Queryable, apiKeyId: string, sandboxId: string): Promise<void> {
  await sql`INSERT INTO developer_sandbox_keys (api_key_id, sandbox_id) VALUES (${apiKeyId}, ${sandboxId})`;
}

export async function copySandboxLink(sql: Queryable, oldKeyId: string, newKeyId: string): Promise<void> {
  await sql`
    INSERT INTO developer_sandbox_keys (api_key_id, sandbox_id)
    SELECT ${newKeyId}, sandbox_id FROM developer_sandbox_keys WHERE api_key_id = ${oldKeyId}`;
}
