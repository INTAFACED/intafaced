import { hashTypedData } from 'viem';
import { z } from 'zod';
import { callHttpRecord } from '@intafaced/contracts/procedure-http';
import { serviceCallSigner, type ServiceAuthMode } from '@intafaced/contracts/service-auth-http';
import type { ServiceSigner } from '@intafaced/contracts/service-keys';
import { TRADE_CLOSING_APPROVAL } from '@intafaced/contracts/trade-closing-approval-procedures';
import type { Act } from './while-paused.js';

export type ClosesFor = (userId: string, act: Extract<Act, { is: 'typed' }>) => Promise<boolean>;

const ASKS_MS = 3_000;
const FIELDS = z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() })));

/**
 * Whether this is the permission with which our own service closes trades while its person's account is frozen, where the exchange takes no close from the
 * wallet itself. svc-trade made it ready and says so by its hash, so nothing can be written differently in it. No clear yes is a no.
 */
export function closesForThem(at: {
  /** svc-trade. Blank: nobody is asked, and a freeze lets no permission through. */
  readonly url: string | undefined;
  readonly secret: string | undefined;
  readonly s2s?: { readonly signer: ServiceSigner; readonly mode: ServiceAuthMode } | undefined;
  readonly fetchFn?: typeof globalThis.fetch;
}): ClosesFor {
  const { url, secret, s2s, fetchFn = globalThis.fetch } = at;
  if (!url || !secret) return async () => false;
  const sign = serviceCallSigner({ service: 'svc-protocol', audience: TRADE_CLOSING_APPROVAL.service, legacySecret: secret, s2s });
  const fetcher: typeof fetch = (input, init) => fetchFn(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(ASKS_MS) });
  return async (userId, { from, domain, types, primaryType, message }) => {
    try {
      const { EIP712Domain: _, ...own } = FIELDS.parse(types);
      const digest = hashTypedData({ domain: { ...domain }, types: own, primaryType, message: { ...message } });
      const said = await callHttpRecord(TRADE_CLOSING_APPROVAL, {
        baseUrl: url,
        input: undefined,
        params: { userId, owner: from, digest },
        sign,
        errorOf: (_path, status) => new Error(`svc-trade answered ${status}`),
        fetcher,
      });
      return said.closes && said.userId.toLowerCase() === userId.toLowerCase() && said.digest.toLowerCase() === digest;
    } catch {
      return false;
    }
  };
}
