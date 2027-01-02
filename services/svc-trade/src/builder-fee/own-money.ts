import type { Sql } from 'postgres';
import { createPublicClient, http, isAddress, parseAbi, type Address } from 'viem';
import { treasuryWallet, venueBuilderAccount, type LedgerClient } from '@intafaced/ledger-client';
import { ZERO, formatAmount, parseAmount, sub, type Amount } from '@intafaced/ledger-client/money';
import { withdrawalAssetOf } from '@intafaced/venue-contracts';
import { unitsToAmount } from '../venue/wallet-arrival-watch.js';
import { OWN_FUNDS_ASSET, type OwnFundsSweepDeps, type OwnFundsWallet } from './own-funds-sweep.js';

/**
 * Our own money in its two places, the exchange and our wallet, against what our books say went there. `putIn` is what we put there ourselves, which
 * no fee of ours explains. Above zero: more lies there than both say. Below: less. Null: not to be compared now, which says neither well nor wrong.
 * So it is while a withdrawal of ours is open, because until it is booked the two sides speak of different moments; an open one that never ends is a
 * trouble of its own.
 */
type Books = { readonly ledger: Pick<LedgerClient, 'balance'>; readonly putIn: Amount };

const ADDRESS = /^0x[0-9a-f]{40}$/;

export async function apartAtVenue(deps: Pick<OwnFundsSweepDeps, 'venue' | 'builder' | 'store'> & Books): Promise<Amount | null> {
  const builder = deps.builder.trim().toLowerCase();
  const { venue } = deps.venue;
  if (!ADDRESS.test(builder)) return null;
  const book = -(await deps.ledger.balance(venueBuilderAccount(venue.id, OWN_FUNDS_ASSET))).amount;
  const sides = new Set([OWN_FUNDS_ASSET, withdrawalAssetOf(venue, OWN_FUNDS_ASSET)]);
  const { value } = await deps.venue.balances({ venueId: venue.id, owner: builder, subAccount: null });
  const there = value.reduce((sum, one) => (sides.has(one.asset) ? sum + one.free + one.locked : sum), ZERO);
  return (await deps.store.open(venue.id)) ? null : sub(there, book + deps.putIn);
}

export async function apartInWallet(
  deps: Pick<OwnFundsSweepDeps, 'store'> & Books & { readonly venueId: string; readonly wallet: OwnFundsWallet; readonly there: Amount },
): Promise<Amount | null> {
  const book = -(await deps.ledger.balance(treasuryWallet(deps.wallet.walletId, OWN_FUNDS_ASSET))).amount;
  return (await deps.store.open(deps.venueId)) ? null : sub(deps.there, book + deps.putIn);
}

export class OwnMoneySettingError extends Error {
  readonly code = 'trade.own_funds_setting_invalid';
}

const BALANCE = parseAbi(['function balanceOf(address) view returns (uint256)']);

/** Reads what a wallet holds of one coin. Null: nobody set where to read it, so it is unknown, and unknown is never zero. */
export function walletReader(rpcUrl: string, coin: string, wallet: string): (() => Promise<Amount>) | null {
  const [url, named] = [rpcUrl.trim(), coin.trim()];
  if (url === '' && named === '') return null;
  const [, chainId = '', token = '', decimals = ''] = /^([1-9]\d{0,9}):(0x[0-9a-fA-F]{40}):(\d{1,2})$/.exec(named) ?? [];
  if (!/^https?:\/\//.test(url) || !isAddress(token, { strict: false }) || !isAddress(wallet, { strict: false }))
    throw new OwnMoneySettingError('TRADE_OWN_FUNDS_WALLET_RPC_URL and _COIN (chain:0xcoin:decimals) are set together');
  const client = createPublicClient({ transport: http(url) });
  const ask = async (address: Address, of: Address) => {
    if ((await client.getChainId()) !== Number(chainId)) throw new OwnMoneySettingError('our wallet: the node answers for another chain');
    return client.readContract({ address, abi: BALANCE, functionName: 'balanceOf', args: [of] });
  };
  return async () => {
    const units = await ask(token, wallet).catch((error: unknown) => {
      if (error instanceof OwnMoneySettingError) throw error;
      // Its own words name the address of the node, and that can hold a key.
      throw new Error(`our wallet could not be read: ${error instanceof Error ? error.name : 'no answer'}`);
    });
    return unitsToAmount(units, Number(decimals));
  };
}

export function putInOf(text: string, name: string): Amount {
  const said = text.trim();
  if (said === '') return ZERO;
  if (!/^\d+(\.\d{1,18})?$/.test(said)) throw new OwnMoneySettingError(`${name} is an amount such as 100 or 100.5`);
  return parseAmount(said);
}

export type OwnMoneyTrouble =
  'venue_apart' | 'wallet_apart' | 'wallet_unread' | 'withdrawal_unexplained' | 'sweep_waits' | 'claim_waits' | 'fees_apart';

/** What a comparison leaves to say: how far apart, null when it found both alike, and undefined when there was none. */
export const saysApart = (amount: Amount | null): string | null | undefined =>
  amount === null ? undefined : amount === ZERO ? null : formatAmount(amount);

/**
 * What is wrong with our own money now, one row for each thing, gone once a look finds it well. The founders' bell reads it (tooling/alarm/facts.mjs)
 * and rings for what two looks in a row have found, half an hour apart or more: what is only on its way is over by then.
 */
export const ownMoneyTroubles = (sql: Sql) => ({
  /** `says` null: well. Undefined: this look could not tell, so what was known stays as it is. Answers whether this is the first look that finds it. */
  async note(venueId: string, kind: OwnMoneyTrouble, says: string | null | undefined): Promise<boolean> {
    if (says === undefined) return false;
    if (says === null) {
      await sql`DELETE FROM trade.own_money_troubles WHERE venue_id = ${venueId} AND kind = ${kind}`;
      return false;
    }
    const [row] = await sql<{ looks: number }[]>`
      INSERT INTO trade.own_money_troubles AS t (venue_id, kind, says) VALUES (${venueId}, ${kind}, ${says})
      ON CONFLICT (venue_id, kind) DO UPDATE SET says = excluded.says, looks = least(t.looks + 1, 1000000), seen_at = now()
      RETURNING looks`;
    return row?.looks === 1;
  },
});
