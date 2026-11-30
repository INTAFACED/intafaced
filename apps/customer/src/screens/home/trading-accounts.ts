import { PROTOCOL_EMBEDDED_WALLET_STATUS, PROTOCOL_VENUE_WALLET_STATUS } from '@intafaced/contracts/protocol-wallet-procedures';
import type { useSession } from '../../features/session/session';
import type { ApiResult } from '../../shared/api';

/**
 * The person's trading accounts at the venue, as lowercase owner addresses, each once: the venue account each wallet they
 * connected to their INTAFACED account owns (svc-protocol's `venueWallet.status`, blocked ones left out), and the one
 * their own INTAFACED wallet owns (svc-protocol's `embeddedWallet.status`, J-wallet-22). Both are svc-protocol's records
 * of the person, so the answer is the same on any device and after the browser is cleared. The connected wallets not
 * read fails the read; the INTAFACED wallet's record not read is `ownUnread`, so a caller says an account may be missing
 * rather than that there is none.
 */
export interface TradingAccounts {
  owners: string[];
  ownUnread: boolean;
}

export async function tradingAccounts(api: ReturnType<typeof useSession>['api'], signal: AbortSignal): Promise<ApiResult<TradingAccounts>> {
  const [wallets, own] = await Promise.all([
    api.call(PROTOCOL_VENUE_WALLET_STATUS, undefined, { signal }),
    api.call(PROTOCOL_EMBEDDED_WALLET_STATUS, undefined, { signal }),
  ]);
  if (!wallets.ok) return wallets;
  const connected = wallets.data.connections
    .filter((connection) => connection.status !== 'blocked')
    .map((connection) => connection.address.toLowerCase());
  const ownAddress = own.ok ? own.data.wallet?.address.toLowerCase() : undefined;
  return { ok: true, data: { owners: [...new Set([...connected, ...(ownAddress ? [ownAddress] : [])])], ownUnread: !own.ok } };
}
