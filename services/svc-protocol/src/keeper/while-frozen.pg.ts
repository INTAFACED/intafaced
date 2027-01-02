import type { Sql } from 'postgres';
import { getAddress } from 'viem';
import type { FreezeDeps } from './while-frozen.js';

/** Made by the app, for anybody: the first wallet of an account or the second. */
export const postgresIsMade =
  (sql: Sql) =>
  async (address: string): Promise<boolean> => {
    const wallet = address.toLowerCase();
    const rows = await sql`
      SELECT 1 FROM protocol.embedded_wallets WHERE lower(address) = ${wallet}
      UNION ALL SELECT 1 FROM protocol.second_wallets WHERE lower(address) = ${wallet} LIMIT 1`;
    return rows.length > 0;
  };

/**
 * Each wallet as it was recorded: made by us, the second one, or connected with a signature and not taken back since. A key that somebody only showed
 * counts for the account it owns now and for nothing else, so whoever holds a stolen everyday key can't hold up the owner with a freeze of their own.
 * An account itself never signs. Asked about, it belongs to whoever showed the key that owns it.
 */
export function postgresPeopleOf(sql: Sql): FreezeDeps['peopleOf'] {
  return async ({ chainId, signer, account }) => {
    const wallet = signer.toLowerCase();
    const rows = await sql<{ person: string }[]>`
      SELECT user_id::text AS person FROM protocol.embedded_wallets WHERE lower(address) = ${wallet}
      UNION SELECT user_id::text FROM protocol.second_wallets WHERE lower(address) = ${wallet}
      UNION SELECT user_id::text FROM protocol.venue_wallet_connections WHERE lower(address) = ${wallet} AND revoked_at IS NULL
      UNION SELECT user_id::text FROM protocol.followed_accounts
        WHERE chain_id = ${chainId} AND account = ${account?.at ?? ''} AND ${account?.owner ?? ''} = ANY (keys)
      UNION SELECT user_id::text FROM protocol.followed_accounts
        WHERE chain_id = ${chainId} AND account IN (${wallet}, ${getAddress(wallet)}) AND own_key IS NOT NULL`;
    return rows.map((row) => row.person);
  };
}
