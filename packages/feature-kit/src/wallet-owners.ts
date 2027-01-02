import { z } from 'zod';
import type { CallerKey } from '@intafaced/contracts/s2s-env';
import type { ServiceName } from '@intafaced/contracts/service-keys';
import { serviceCallSigner } from '@intafaced/contracts/service-auth-http';

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const answer = z.strictObject({ wallet: address, owners: z.array(z.uuid()) });

export interface WalletOwnersReader {
  ownersOf(wallet: string): Promise<readonly string[]>;
}
export class WalletOwnersUnanswered extends Error {}

/** Only a matching, current answer can say that a wallet belongs to nobody here. */
export function walletOwnersReader(at: {
  readonly url: string;
  readonly service: ServiceName;
  readonly secret: string;
  /** Named by every caller, so that nobody forgets it: undefined where no keys are handed out. */
  readonly s2s: CallerKey | undefined;
  readonly timeoutMs?: number;
}): WalletOwnersReader {
  const base = at.url.replace(/\/+$/, '');
  const sign = serviceCallSigner({ service: at.service, audience: 'svc-protocol', legacySecret: at.secret, s2s: at.s2s });
  return {
    async ownersOf(wallet) {
      if (!address.safeParse(wallet).success) throw new WalletOwnersUnanswered('A wallet address is needed');
      const lower = wallet.toLowerCase();
      const url = new URL(`${base}/internal/wallet-owners/${lower}`);
      try {
        const response = await fetch(url, {
          headers: sign('', { method: 'GET', url, contentType: '' }),
          redirect: 'error',
          signal: AbortSignal.timeout(at.timeoutMs ?? 3_000),
        });
        if (response.status === 200) {
          const result = answer.safeParse(await response.json());
          if (result.success && result.data.wallet === lower) return result.data.owners;
        }
      } catch {
        throw new WalletOwnersUnanswered('svc-protocol did not answer');
      }
      throw new WalletOwnersUnanswered('svc-protocol did not identify the owners of this wallet');
    },
  };
}
