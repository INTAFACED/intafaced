import { lowerHex } from '@intafaced/feature-kit';
import { DESK_PLACES } from '@intafaced/payout-desk-contract/places';
import {
  LONGEST_LINK,
  moreCardsAddress,
  payOnceAddress,
  payTogetherAddress,
  vaultAddress,
  walletCardAddress,
} from '@intafaced/personal-pay-vault';
import { allSavingsPlaces } from '@intafaced/savings-pool';
import type { Address, Hex } from 'viem';
import type { App } from './app.js';

/**
 * Who pays out on the networks of our own machines what somebody takes out of trading or Spending (`tooling/scripts/local-test-chain.mjs`). It signs with
 * another key on each stack and always sends the transaction itself. Nobody has a key for this address, so on any other network it is nobody.
 */
export const PAYS_OUT: Address = '0x0000000000000000000000000000000000ba1d01';

/** Every contract of ours that these dollars come out of: links, payments and cards, savings, and payouts. None of them is anybody's wallet. */
export function ourPlaces(token: Address): ReadonlySet<string> {
  const pay = payOnceAddress(token);
  const desk = DESK_PLACES[token.toLowerCase()];
  return new Set(
    [
      vaultAddress(token, LONGEST_LINK),
      pay,
      walletCardAddress(pay),
      moreCardsAddress(pay),
      payTogetherAddress(pay),
      ...allSavingsPlaces(token).map(({ address }) => address),
      ...(desk === undefined ? [] : [desk]),
    ].map((at) => at.toLowerCase()),
  );
}
const places = new Map<Address, ReadonlySet<string>>();
const placesOf = (token: Address): ReadonlySet<string> => {
  const known = places.get(token) ?? ourPlaces(token);
  places.set(token, known);
  return known;
};

/**
 * Whether a transfer is no buyer's: the app brought it there, or it came by another wallet of whoever owns this one. Null: nobody can say yet. It fails where
 * somebody who has to be asked doesn't answer, and never guesses.
 */
export async function isOwnMoney(
  { network, sql, wallets, spends }: Pick<App, 'network' | 'sql' | 'wallets' | 'spends'>,
  { tx, from, to }: { readonly tx: Hex; readonly from: Address; readonly to: Address },
): Promise<boolean | null> {
  if (placesOf(network.at.token).has(from)) return true;
  const origin = await network.originOf(tx, from);
  if (origin === null) return null;
  // Whoever fetches it with the very wallet that it comes to isn't paid by a buyer.
  if (origin.outOfSavings || origin.by === PAYS_OUT || origin.by === to) return true;
  const senders = (await Promise.all([...new Set([from, origin.by])].map((one) => wallets.ownersOf(one)))).flat();
  if (senders.length > 0 && (await sql`SELECT 1 FROM offers WHERE to_wallet = ${to} AND owner IN ${sql(senders)} LIMIT 1`).length > 0)
    return true;
  return spends ? (await spends.returns({ wallet: to, from, transaction: lowerHex(tx) })).theirs : false;
}
