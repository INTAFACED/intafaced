import { NOTIFY_HEARD, NOTIFY_WAY_GONE } from '@intafaced/contracts/notify-ways-procedures';
import { callHttpRecord } from '@intafaced/contracts/procedure-http';
import type { CallerKey } from '@intafaced/contracts/s2s-env';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

/** The devices, addresses and chats on which somebody hears of their money. svc-notify alone knows them. */
export interface WaysReader {
  /** Whether one of them went in that time. Fails on anything that isn't a clear answer about this very person. */
  gone(userId: string, from: Date, to: Date): Promise<boolean>;
  /** Since when they could hear of the notice with this key. Null: not yet. Fails as above. */
  heard(userId: string, notice: string): Promise<Date | null>;
}
export function waysReader(at: {
  readonly url: string;
  readonly secret: string;
  readonly s2s: CallerKey | undefined;
  readonly timeoutMs: number;
}): WaysReader {
  const sign = serviceCallSigner({ service: 'svc-money', audience: NOTIFY_WAY_GONE.service, legacySecret: at.secret, s2s: at.s2s });
  const fetcher: typeof fetch = (input, init) => fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(at.timeoutMs) });
  const asks = (what: string) => ({
    baseUrl: at.url,
    sign,
    errorOf: (_path: string, status: number) => new Error(`svc-notify answered ${status} instead of ${what}`),
    fetcher,
  });
  const about = <T extends { readonly userId: string }>(userId: string, said: T): T => {
    if (said.userId.toLowerCase() !== userId.toLowerCase()) throw new Error('svc-notify answered about somebody else');
    return said;
  };
  return {
    async gone(userId, from, to) {
      const input = { userId, from: from.toISOString(), to: to.toISOString() };
      return about(userId, await callHttpRecord(NOTIFY_WAY_GONE, { ...asks('whether a way went'), input })).gone;
    },
    async heard(userId, notice) {
      const { since } = about(
        userId,
        await callHttpRecord(NOTIFY_HEARD, { ...asks('since when they could hear'), input: { userId, notice } }),
      );
      return since === null ? null : new Date(since);
    },
  };
}
