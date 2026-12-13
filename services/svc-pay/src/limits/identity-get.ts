import type { ServiceAuthMode, ServiceSigner } from '@intafaced/contracts';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

export interface IdentityReadOptions {
  readonly baseUrl: string;
  readonly internalSecret: string;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
  readonly s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
}

const DEFAULT_TIMEOUT_MS = 2_000;

export function createIdentityGet(options: IdentityReadOptions, client: string): (path: string, what: string) => Promise<unknown> {
  if (!options.internalSecret.trim()) throw new Error(`${client} needs the internal service secret`);
  const base = options.baseUrl.replace(/\/$/, '');
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const sign = serviceCallSigner({ service: 'svc-pay', audience: 'svc-identity', legacySecret: options.internalSecret, s2s: options.s2s });

  return async (path, what) => {
    const target = `${base}${path}`;
    let response: Response;
    try {
      response = await fetchImpl(target, {
        method: 'GET',
        headers: {
          'content-type': 'application/json',
          ...sign('', { method: 'GET', url: new URL(target), contentType: 'application/json' }),
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (cause) {
      throw new Error(`identity unreachable: ${what} not read`, { cause });
    }
    if (!response.ok) throw new Error(`identity refused the ${what} read (${response.status})`);
    try {
      return await response.json();
    } catch (cause) {
      throw new Error(`identity answered with a body that is not JSON: ${what} not read`, { cause });
    }
  };
}
