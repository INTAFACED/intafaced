import { PROTOCOL_EMBEDDED_WALLET_STATUS, PROTOCOL_VENUE_WALLET_STATUS } from '@intafaced/contracts/protocol-wallet-procedures';
import type { useSession } from '../../session';
import type { ApiResult } from '../../../shared/api';

/** How often a page that shows open positions asks the venue for them again. */
export const POSITION_REFRESH_MS = 5_000;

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
  const made = wallets.data.made?.address.toLowerCase();
  if (!own.ok && made && !connected.includes(made)) return own;
  const ownAddress = own.ok ? own.data.wallet?.address.toLowerCase() : undefined;
  return { ok: true, data: { owners: [...new Set([...connected, ...(ownAddress ? [ownAddress] : [])])], ownUnread: !own.ok } };
}
