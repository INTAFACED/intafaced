import { NOTIFY_WAY_GONE } from '@intafaced/contracts/notify-ways-procedures';
import { callHttpRecord } from '@intafaced/contracts/procedure-http';
import { serviceCallSigner, type ServiceAuthMode } from '@intafaced/contracts/service-auth-http';
import type { ServiceSigner } from '@intafaced/contracts/service-keys';

/** The devices, addresses and chats on which somebody hears of their money. svc-notify alone knows them. */
export interface WaysReader {
  /** Whether one of them went in that time. Fails on anything that isn't a clear answer about this very person. */
  gone(userId: string, from: Date, to: Date): Promise<boolean>;
}
export function waysReader(at: {
  readonly url: string;
  readonly secret: string;
  readonly s2s?: { readonly signer: ServiceSigner; readonly mode: ServiceAuthMode } | undefined;
  readonly timeoutMs: number;
}): WaysReader {
  const sign = serviceCallSigner({ service: 'svc-money', audience: NOTIFY_WAY_GONE.service, legacySecret: at.secret, s2s: at.s2s });
  return {
    async gone(userId, from, to) {
      const said = await callHttpRecord(NOTIFY_WAY_GONE, {
        baseUrl: at.url,
        input: { userId, from: from.toISOString(), to: to.toISOString() },
        sign,
        errorOf: (_path, status) => new Error(`svc-notify answered ${status} instead of whether a way went`),
        fetcher: (input, init) => fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(at.timeoutMs) }),
      });
      if (said.userId.toLowerCase() !== userId.toLowerCase()) throw new Error('svc-notify answered about somebody else');
      return said.gone;
    },
  };
}
