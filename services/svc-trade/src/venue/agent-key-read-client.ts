import type { AgentKeyCalls, AgentKeyRead, ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { AGENT_KEY_CALLS_PATH, AGENT_KEY_READ_PATH, agentKeyCallsSchema, agentKeyReadSchema } from '@intafaced/contracts/identity';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

export interface AgentKeyReader {
  read(userId: string, keyId: string): Promise<AgentKeyRead | null>;
}

const FETCH_MS = 3_000;

export function createAgentKeyReader(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): AgentKeyReader {
  const target = `${baseUrl.replace(/\/+$/, '')}${AGENT_KEY_READ_PATH}`;
  const sign = serviceCallSigner({ service: 'svc-trade', audience: 'svc-identity', legacySecret: internalSecret, s2s });
  return {
    async read(userId, keyId) {
      const raw = JSON.stringify({ userId, keyId });
      let response: Response;
      try {
        response = await fetchFn(target, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...sign(raw, { method: 'POST', url: new URL(target), contentType: 'application/json' }),
          },
          body: raw,
          redirect: 'error',
          signal: AbortSignal.timeout(FETCH_MS),
        });
      } catch {
        return null;
      }
      if (!response.ok) return null;
      try {
        const parsed = agentKeyReadSchema.safeParse(await response.json());
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
  };
}

export interface AgentKeyCallReader {
  calls(userId: string, keyId: string, limit: number): Promise<AgentKeyCalls | null>;
}

export function createAgentKeyCallReader(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): AgentKeyCallReader {
  const target = `${baseUrl.replace(/\/+$/, '')}${AGENT_KEY_CALLS_PATH}`;
  const sign = serviceCallSigner({ service: 'svc-trade', audience: 'svc-identity', legacySecret: internalSecret, s2s });
  return {
    async calls(userId, keyId, limit) {
      const raw = JSON.stringify({ userId, keyId, limit });
      let response: Response;
      try {
        response = await fetchFn(target, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...sign(raw, { method: 'POST', url: new URL(target), contentType: 'application/json' }),
          },
          body: raw,
          redirect: 'error',
          signal: AbortSignal.timeout(FETCH_MS),
        });
      } catch {
        return null;
      }
      if (!response.ok) return null;
      try {
        const parsed = agentKeyCallsSchema.safeParse(await response.json());
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
  };
}
