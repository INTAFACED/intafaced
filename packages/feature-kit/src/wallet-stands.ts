import { z } from 'zod';
import type { CallerKey } from '@intafaced/contracts/s2s-env';
import type { ServiceName } from '@intafaced/contracts/service-keys';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

const answer = z.strictObject({ userId: z.string(), wallet: z.string(), stands: z.boolean(), since: z.iso.datetime().nullable() });

/** Nobody could say it. Whoever hears this sends nothing now, and asks again. */
export class WalletStandsUnanswered extends Error {}
export interface WalletStandsReader {
  /**
   * Whether a wallet that this person brought is still theirs, connected and on no list. False only on a clear no about this very wallet and person.
   * Ask right before something leaves it, and never keep the answer. `since`: when this very connection was made. What was signed under another one doesn't
   * go under this one: in between they may have paid in another way. Null: none is needed, because we made the wallet for them.
   */
  stands(userId: string, wallet: string): Promise<{ readonly stands: boolean; readonly since: Date | null }>;
}
/** `secret`: what svc-protocol knows us by, INTERNAL_SERVICE_SECRET or the one that opens this door alone (PROTOCOL_WALLET_STANDS_READ_SECRET there). */
export function walletStandsReader(at: {
  readonly url: string;
  readonly service: ServiceName;
  readonly secret: string;
  /** Named by every caller, so that nobody forgets it: undefined where no keys are handed out. */
  readonly s2s: CallerKey | undefined;
  readonly timeoutMs?: number;
}): WalletStandsReader {
  const base = at.url.replace(/\/+$/, '');
  const sign = serviceCallSigner({ service: at.service, audience: 'svc-protocol', legacySecret: at.secret, s2s: at.s2s });
  return {
    async stands(userId, wallet) {
      const [user, address] = [userId.toLowerCase(), wallet.toLowerCase()];
      const url = new URL(`${base}/internal/wallet-stands/${encodeURIComponent(user)}/${encodeURIComponent(address)}`);
      let said: unknown;
      try {
        const response = await fetch(url, {
          headers: sign('', { method: 'GET', url, contentType: '' }),
          redirect: 'error',
          signal: AbortSignal.timeout(at.timeoutMs ?? 3_000),
        });
        said = response.status === 200 ? await response.json() : null;
      } catch {
        throw new WalletStandsUnanswered('svc-protocol did not answer');
      }
      const { success, data } = answer.safeParse(said);
      if (!success || data.userId.toLowerCase() !== user || data.wallet.toLowerCase() !== address)
        throw new WalletStandsUnanswered('svc-protocol did not say whether this wallet still stands');
      return { stands: data.stands, since: data.since === null ? null : new Date(data.since) };
    },
  };
}
