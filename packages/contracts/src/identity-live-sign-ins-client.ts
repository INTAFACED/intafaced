import { IDENTITY_LIVE_SIGN_INS } from './identity-live-sign-ins-procedures.js';
import { callHttpRecord } from './procedure-http.js';
import { serviceCallSigner, type ServiceAuthMode } from './service-auth-http.js';
import type { ServiceSigner } from './service-keys.js';

/** Each sign-in that is still open, with when somebody last used the app in it. Null: nobody could say when. */
export type LiveSignIns = ReadonlyMap<string, Date | null>;
export type LiveSignInsRead = (userId: string) => Promise<LiveSignIns | 'unknown'>;

const READ_MS = 3_000;

export function createIdentityLiveSignInsRead(options: {
  readonly service: (typeof IDENTITY_LIVE_SIGN_INS.access.callers)[number];
  readonly baseUrl: string;
  readonly internalSecret: string;
  readonly s2s: { signer: ServiceSigner; mode: ServiceAuthMode } | undefined;
  readonly fetchFn?: typeof globalThis.fetch;
}): LiveSignInsRead {
  const sign = serviceCallSigner({
    service: options.service,
    audience: IDENTITY_LIVE_SIGN_INS.service,
    legacySecret: options.internalSecret,
    s2s: options.s2s,
  });
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const fetcher: typeof fetch = (input, init) => fetchFn(input, { ...init, signal: AbortSignal.timeout(READ_MS) });
  return async (userId) => {
    try {
      const reply = await callHttpRecord(IDENTITY_LIVE_SIGN_INS, {
        baseUrl: options.baseUrl,
        input: undefined,
        params: { userId },
        sign,
        errorOf: (_path, status) => new Error(`identity refused the live sign-ins read (${status})`),
        fetcher,
      });
      if (reply.userId.toLowerCase() !== userId.toLowerCase()) return 'unknown';
      return new Map(
        reply.signIns.map((signIn) => {
          const at = reply.usedAt?.[signIn];
          return [signIn, at === undefined ? null : new Date(at)];
        }),
      );
    } catch {
      return 'unknown';
    }
  };
}
