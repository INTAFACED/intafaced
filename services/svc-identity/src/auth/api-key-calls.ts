import type { Sql } from 'postgres';
import { z } from 'zod';
import type { ApiKeyCallRecordInput, ApiKeyCallRecordOutput, ApiKeyCallsInput, ApiKeyCallsOutput } from '@intafaced/contracts/api-keys';
import { apiKeyIpAllowed } from './api-key-ip.js';

export class ApiKeyCallsError extends Error {
  constructor(
    message: string,
    readonly code: 'identity.key_not_found',
  ) {
    super(message);
    this.name = 'ApiKeyCallsError';
  }
}

export async function recordApiKeyCall(sql: Sql, input: ApiKeyCallRecordInput): Promise<ApiKeyCallRecordOutput> {
  const keys = await sql<Array<{ id: string; ip_allowlist: string[] | null }>>`
    SELECT id, ip_allowlist FROM api_keys WHERE key_hash = ${input.keyHash}
  `;
  const key = keys[0];
  if (!key) return { recorded: false };
  const allowlist = key.ip_allowlist ?? [];
  const outside = allowlist.length > 0 && !apiKeyIpAllowed(allowlist, input.clientIp);
  const path = input.path.split('?')[0]!;
  await sql`
    INSERT INTO api_key_calls (request_id, key_id, method, path, status, error_code, outside_ip_list, called_at)
    VALUES (${input.requestId}, ${key.id}, ${input.method.toUpperCase()}, ${path}, ${input.status}, ${input.errorCode ?? null}, ${outside}, ${input.at})
    ON CONFLICT (request_id) DO NOTHING
  `;
  return { recorded: true };
}

type CallRow = {
  request_id: string;
  method: string;
  path: string;
  status: number;
  error_code: string | null;
  outside_ip_list: boolean;
  called_at: Date;
};

const Counted = z.object({ total: z.number().int().min(0) });

function dayStart(day: string): Date {
  return new Date(`${day}T00:00:00.000Z`);
}

export async function listApiKeyCalls(
  sql: Sql,
  userId: string,
  input: ApiKeyCallsInput,
  now: Date = new Date(),
): Promise<ApiKeyCallsOutput> {
  const owned = await sql<Array<{ id: string }>>`SELECT id FROM api_keys WHERE id = ${input.keyId} AND user_id = ${userId}`;
  if (!owned[0]) throw new ApiKeyCallsError('API key not found', 'identity.key_not_found');
  const from = input.from ? dayStart(input.from) : null;
  const until = input.to ? new Date(dayStart(input.to).getTime() + 86_400_000) : null;
  const matching = sql`
    key_id = ${input.keyId}
      ${input.status === undefined ? sql`` : sql`AND status = ${input.status}`}
      ${from === null ? sql`` : sql`AND called_at >= ${from}`}
      ${until === null ? sql`` : sql`AND called_at < ${until}`}`;
  const counted = await sql`SELECT count(*)::int AS total FROM api_key_calls WHERE ${matching}`;
  const rows = await sql<CallRow[]>`
    SELECT request_id, method, path, status, error_code, outside_ip_list, called_at
    FROM api_key_calls
    WHERE ${matching}
    ORDER BY called_at DESC, request_id
    LIMIT ${input.limit}
  `;
  return {
    keyId: input.keyId,
    asOf: now.toISOString(),
    total: Counted.parse(counted[0]).total,
    calls: rows.map((row) => ({
      requestId: row.request_id,
      method: row.method,
      path: row.path,
      status: row.status,
      errorCode: row.error_code,
      outsideIpList: row.outside_ip_list,
      at: row.called_at.toISOString(),
    })),
  };
}
