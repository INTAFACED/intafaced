import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { selfFreezeStateSchema } from '@intafaced/contracts/identity';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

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

export interface AccountFreezeRead {
  frozen(userId: string): Promise<boolean>;
  /** Since when it is frozen by its owner. Null: it isn't. */
  since(userId: string): Promise<Date | null>;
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
  async function read(userId: string): Promise<{ readonly frozen: boolean; readonly since: string | null }> {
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
    return parsed.data;
  }
  return {
    frozen: async (userId) => (await read(userId)).frozen,
    async since(userId) {
      const { frozen, since } = await read(userId);
      if (frozen && since === null) throw new AccountFreezeUnavailable('identity named no moment for the freeze');
      return frozen && since !== null ? new Date(since) : null;
    },
  };
}

export class MemoryFreezeRead implements AccountFreezeRead {
  readonly frozenUsers = new Set<string>();
  /** Since when, where a test names it. */
  readonly moments = new Map<string, Date>();
  down = false;
  async frozen(userId: string) {
    if (this.down) throw new AccountFreezeUnavailable('TEST: identity down');
    return this.frozenUsers.has(userId);
  }
  async since(userId: string) {
    return (await this.frozen(userId)) ? (this.moments.get(userId) ?? new Date()) : null;
  }
}
