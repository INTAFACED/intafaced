import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { unwrapTrpcData } from '@intafaced/contracts/action-approval-client';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

export type OwnAgentPolicyAnswer = { readonly allowed: true } | { readonly allowed: false; readonly code: string };

export interface OwnAgentPolicy {
  check(userId: string, agentId: string, action: 'place_order', account: 'main' | `sub:${string}`): Promise<OwnAgentPolicyAnswer | null>;
}

const OWN_AGENT_POLICY_PATH = '/trpc/own.policy.forService';
const FETCH_MS = 3_000;
const CODE_RE = /^agents\.[a-z_.]+$/;

export function createOwnAgentPolicy(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): OwnAgentPolicy {
  const target = `${baseUrl.replace(/\/+$/, '')}${OWN_AGENT_POLICY_PATH}`;
  const sign = serviceCallSigner({ service: 'svc-trade', audience: 'svc-agents', legacySecret: internalSecret, s2s });
  return {
    async check(userId, agentId, action, account) {
      const raw = JSON.stringify({ userId, id: agentId, action, account });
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
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        return null;
      }
      if (response.ok) {
        const outcome = (unwrapTrpcData(body) as { outcome?: unknown } | null)?.outcome;
        return outcome === 'allowed' || outcome === 'no_rule' ? { allowed: true } : null;
      }
      const message = (body as { error?: { message?: unknown } })?.error?.message;
      if ((response.status === 403 || response.status === 404) && typeof message === 'string' && CODE_RE.test(message)) {
        return { allowed: false, code: message };
      }
      return null;
    },
  };
}

export class FixedOwnAgentPolicy implements OwnAgentPolicy {
  readonly calls: Array<{ userId: string; agentId: string; account: string }> = [];
  constructor(public answer: OwnAgentPolicyAnswer | null = { allowed: true }) {}
  async check(userId: string, agentId: string, _action: 'place_order', account: 'main' | `sub:${string}`) {
    this.calls.push({ userId, agentId, account });
    return this.answer;
  }
}
