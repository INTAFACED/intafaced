import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { selfFreezeStateSchema } from '@intafaced/contracts/identity';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import { trpcRecordReply, trpcRecordRequest } from '@intafaced/contracts/procedure-trpc';
import { QUANT_STUDIO_GET } from '@intafaced/contracts/quant-studio-procedures';

export interface StrategyVersionRead {
  readonly name: string;
  readonly version: number;
  readonly blocks: ReadonlyArray<{ readonly side: 'buy' | 'sell'; readonly symbol: string; readonly qty: string }>;
  readonly signalRules: boolean;
  readonly approvalRequired: boolean;
}

export interface StrategySource {
  version(forwarded: Record<string, string>, strategyId: string, version: number): Promise<StrategyVersionRead | null>;
}

export class StrategySourceUnavailable extends Error {}

const FETCH_MS = 3_000;

export function createQuantStrategySource(baseUrl: string, fetchFn: typeof globalThis.fetch = globalThis.fetch): StrategySource {
  return {
    async version(forwarded, strategyId, version) {
      let target: string;
      try {
        target = trpcRecordRequest(QUANT_STUDIO_GET, baseUrl.replace(/\/+$/, ''), { id: strategyId }).url;
      } catch {
        throw new StrategySourceUnavailable('svc-quant cannot be asked for that strategy');
      }
      let response: Response;
      try {
        response = await fetchFn(target, { method: 'GET', headers: forwarded, redirect: 'error', signal: AbortSignal.timeout(FETCH_MS) });
      } catch {
        throw new StrategySourceUnavailable('svc-quant did not answer');
      }
      let body: unknown;
      try {
        body = await response.json();
      } catch {
        throw new StrategySourceUnavailable('svc-quant answered outside its contract');
      }
      if (response.status === 404) return null;
      if (!response.ok) throw new StrategySourceUnavailable(`svc-quant refused the read (${response.status})`);
      const head = trpcRecordReply(QUANT_STUDIO_GET, body);
      if (!head) throw new StrategySourceUnavailable('svc-quant answered outside its contract');
      const v = head.versions.find((x) => x.version === version);
      if (!v) return null;
      const approved = head.liveApproval.approvedVersions.includes(version);
      return {
        name: v.name,
        version,
        blocks: v.blocks,
        signalRules: v.modules !== null,
        approvalRequired: head.liveApproval.required && !approved,
      };
    },
  };
}

export interface AccountFreezeRead {
  frozen(userId: string): Promise<boolean>;
}

export class AccountFreezeUnavailable extends Error {}

export function createIdentityFreezeRead(
  baseUrl: string,
  internalSecret: string,
  s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined,
  fetchFn: typeof globalThis.fetch = globalThis.fetch,
): AccountFreezeRead {
  const base = baseUrl.replace(/\/+$/, '');
  const sign = serviceCallSigner({ service: 'svc-trade', audience: 'svc-identity', legacySecret: internalSecret, s2s });
  return {
    async frozen(userId) {
      const target = `${base}/internal/self-freeze/${encodeURIComponent(userId)}`;
      let response: Response;
      try {
        response = await fetchFn(target, {
          method: 'GET',
          headers: sign('', { method: 'GET', url: new URL(target), contentType: '' }),
          signal: AbortSignal.timeout(FETCH_MS),
        });
      } catch {
        throw new AccountFreezeUnavailable('identity did not answer the freeze read');
      }
      if (!response.ok) throw new AccountFreezeUnavailable(`identity refused the freeze read (${response.status})`);
      const parsed = selfFreezeStateSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success || parsed.data.userId.toLowerCase() !== userId.toLowerCase()) {
        throw new AccountFreezeUnavailable('identity answered the freeze read outside its contract');
      }
      return parsed.data.frozen;
    },
  };
}

export class MemoryFreezeRead implements AccountFreezeRead {
  readonly frozenUsers = new Set<string>();
  down = false;
  async frozen(userId: string) {
    if (this.down) throw new AccountFreezeUnavailable('TEST: identity down');
    return this.frozenUsers.has(userId);
  }
}
