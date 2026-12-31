/**
 * The dollars of the network where protected accounts stand. Whoever sends some back out finds them in their own wallet there, so that wallet has to know
 * them, whatever the exchange itself takes in or pays out.
 */
import type { VenueWithdrawalNetwork } from '@intafaced/contracts/protocol-venue-account';
import { PROTOCOL_PROTECTED_ACCOUNT_WHERE } from '@intafaced/contracts/protocol-protected-account-procedures';
import { networkLabel } from '../../../features/protocol/plain';
import { api, read, userId } from '../services';
import type { Get } from '../store';

const WHERE_MS = 300_000;
/** Where protected accounts can be made. Its engine begins with the same read (`live/protected`). */
export const protectedWhere = (user: string) =>
  read(
    `next-protected-where:${user}`,
    (signal: AbortSignal) => api.read().call(PROTOCOL_PROTECTED_ACCOUNT_WHERE, undefined, { signal }),
    WHERE_MS,
  );
/** Only where money has no value: anywhere else the app itself has to name the contract first (`CONTRACTS` in `live/protected`). */
export function placeDollars(get: Get): readonly VenueWithdrawalNetwork[] {
  const user = get(userId),
    now = user === null ? null : get(protectedWhere(user)).data;
  return (now?.places ?? []).flatMap((one) => {
    if (one.state !== 'ready') return [];
    const { chainId } = one,
      { cashless, name: network } = networkLabel(chainId);
    return cashless ? one.dollars.map(({ token, decimals: tokenDecimals }) => ({ chainId, network, token, tokenDecimals })) : [];
  });
}
/** What the exchange says of itself, and these dollars among those that are known by their contract. Never for what the exchange pays out. */
export const withPlace = <T extends { readonly withdrawalNetworks?: VenueWithdrawalNetwork[] | undefined }>(get: Get, up: T): T => {
  const more = placeDollars(get);
  return more.length > 0 ? { ...up, withdrawalNetworks: [...(up.withdrawalNetworks ?? []), ...more] } : up;
};
