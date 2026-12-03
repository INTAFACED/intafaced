import type { KycGatesOutput } from '@intafaced/contracts/identity-kyc-capabilities';
import { IDENTITY_KYC_GATES_READ } from '@intafaced/contracts/identity-kyc-procedures';
import { trpcRecordReply, trpcRecordRequest } from '@intafaced/contracts/procedure-trpc';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';
import type { IdentityReadOptions } from './identity-get.js';

/** The customer's live KYC capabilities from svc-identity (`kyc.gates.read`). Omitted until wired. */
export type KycGatesOf = (userId: string) => Promise<KycGatesOutput>;

const DEFAULT_TIMEOUT_MS = 2_000;

/**
 * Reads the customer's live KYC capabilities per withdrawal from svc-identity's `kyc.gates.read`
 * (`IDENTITY_KYC_GATES_READ`), service-authenticated like every other internal read. Nothing is cached or copied.
 *
 * Every failure THROWS (transport, timeout, non-2xx, off-contract body, or body for another user); the guard
 * composer maps any throw to `pay.guard_unavailable`, failing closed.
 */
export function createIdentityKycGatesClient(options: IdentityReadOptions): KycGatesOf {
  if (!options.internalSecret.trim()) throw new Error('identity KYC gates client needs the internal service secret');
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const sign = serviceCallSigner({
    service: 'svc-pay',
    audience: IDENTITY_KYC_GATES_READ.service,
    legacySecret: options.internalSecret,
    s2s: options.s2s,
  });

  return async (userId) => {
    const sent = trpcRecordRequest(IDENTITY_KYC_GATES_READ, options.baseUrl, { userId });
    let response: Response;
    try {
      response = await fetchImpl(sent.url, {
        method: sent.method,
        headers: sign('', { method: sent.method, url: new URL(sent.url), contentType: '' }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new Error('identity unreachable: KYC gates not read');
    }
    if (!response.ok) throw new Error(`identity refused the KYC gates read (${response.status})`);
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new Error('identity answered with a body that is not JSON: KYC gates not read');
    }
    const parsed = trpcRecordReply(IDENTITY_KYC_GATES_READ, body);
    if (!parsed) throw new Error('identity answered off the published KYC gates contract: KYC gates not read');
    if (parsed.userId.toLowerCase() !== userId.toLowerCase()) {
      throw new Error('identity answered for a different user: KYC gates not read');
    }
    return parsed;
  };
}
