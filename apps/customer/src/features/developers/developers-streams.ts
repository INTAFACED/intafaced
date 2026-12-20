import { z } from 'zod';
import type { ApiClient, ApiResult } from '../../shared/api';
import type { Read } from './use-read';
import {
  STREAM_ENDPOINTS,
  STREAM_HOST_ROLES,
  streamHostsSchema,
  streamsSchema,
  policySchema,
} from '@intafaced/contracts/customer-developers-developers-streams';
export { STREAM_ENDPOINTS, STREAM_HOST_ROLES } from '@intafaced/contracts/customer-developers-developers-streams';

export type StreamEndpoint = (typeof STREAM_ENDPOINTS)[number];
export type StreamHostRole = (typeof STREAM_HOST_ROLES)[number];

export const STREAM_ENDPOINT_PATH: Readonly<Record<StreamEndpoint, string>> = {
  public: '/stream',
  private: '/private/stream',
  business: '/drop-copy/stream',
};

const DEVELOPER_STREAM_HOSTS_UNSET = 'trade.developer_stream_hosts_unset';

export type PerIpPolicy = NonNullable<z.infer<typeof policySchema>['perIp']>;

export const readStreamHosts = (api: ApiClient, signal: AbortSignal): Promise<ApiResult<z.infer<typeof streamHostsSchema>>> =>
  api.plain('trade', '/developer-portal/stream-hosts', streamHostsSchema, { signal });

async function readStreamService<T>(path: string, schema: z.ZodType<T>, signal: AbortSignal): Promise<ApiResult<T>> {
  try {
    const response = await fetch(`/ws${path}`, { signal, credentials: 'same-origin', headers: { accept: 'application/json' } });
    if (!response.ok)
      return { ok: false, reason: 'unreachable', message: `svc-ws ${path} answered ${response.status}`, status: response.status };
    const parsed = schema.safeParse(await response.json());
    return parsed.success
      ? { ok: true, data: parsed.data }
      : { ok: false, reason: 'invalid_response', message: `svc-ws ${path} answered an unexpected shape` };
  } catch {
    return signal.aborted
      ? { ok: false, reason: 'aborted', message: 'stopped' }
      : { ok: false, reason: 'unreachable', message: `svc-ws ${path} could not be reached` };
  }
}

export const readStreamTiming = (signal: AbortSignal) => readStreamService('/streams', streamsSchema, signal);
export const readStreamPolicy = (signal: AbortSignal) => readStreamService('/policy', policySchema, signal);

export type StreamHostCell = { state: 'unset' } | { state: 'set'; url: string };

export function streamHostsView(
  read: Read<z.infer<typeof streamHostsSchema>>,
):
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'table'; host: (endpoint: StreamEndpoint, role: StreamHostRole) => StreamHostCell; unsetCode: string | null } {
  if (read.status === 'loading') return { kind: 'loading' };
  if (read.status === 'failed') {
    return read.code === DEVELOPER_STREAM_HOSTS_UNSET
      ? { kind: 'table', host: () => ({ state: 'unset' }), unsetCode: read.code }
      : { kind: 'failed' };
  }
  const { endpoints } = read.data;
  return {
    kind: 'table',
    host: (endpoint, role) => {
      const host = endpoints.find((row) => row.endpoint === endpoint && row.role === role)?.host?.trim();
      return host ? { state: 'set', url: `wss://${host}` } : { state: 'unset' };
    },
    unsetCode: null,
  };
}

export function pingView(
  read: Read<z.infer<typeof streamsSchema>>,
): { kind: 'loading' } | { kind: 'failed' } | { kind: 'unset' } | { kind: 'set'; seconds: number } {
  if (read.status === 'loading') return { kind: 'loading' };
  if (read.status === 'failed') return { kind: 'failed' };
  const ms = read.data.timing?.heartbeatMs ?? null;
  if (ms === null) return { kind: 'unset' };
  return { kind: 'set', seconds: Math.max(1, Math.round(ms / 1000)) };
}

export function policyView(
  read: Read<z.infer<typeof policySchema>>,
): { kind: 'loading' } | { kind: 'failed' } | { kind: 'unpublished' } | { kind: 'published'; perIp: PerIpPolicy } {
  if (read.status === 'loading') return { kind: 'loading' };
  if (read.status === 'failed') return { kind: 'failed' };
  return read.data.perIp ? { kind: 'published', perIp: read.data.perIp } : { kind: 'unpublished' };
}

export const PROTOCOL_GUIDE = [
  { protocol: 'rest', module: 'svc-trade' },
  { protocol: 'websocket', module: 'svc-ws' },
] as const;
