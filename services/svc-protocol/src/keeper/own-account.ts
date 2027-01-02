import type { Sql } from 'postgres';
import { getAddress, type Address } from 'viem';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import type { KeeperClient } from './look.js';

const { abi } = loadArtifact('AccountKeeper');
const ownerOf = z.object({ owner: z.string().transform((value) => value.toLowerCase()) });

/** As long as a higher limit waits. So whoever sits in front of somebody's open app gets round no limit with an account of their own. */
export const OWN_AFTER_HOURS = 24;

interface Place {
  readonly userId: string;
  readonly chainId: number;
  readonly account: string;
}
/** Which of the accounts somebody follows we take for their own, and since when they know it. Every key in small letters. */
export interface OwnAccounts {
  /** The key by which that account is theirs, once they have known of it for a day. Null: it isn't, or not yet. */
  keyOf(at: Place): Promise<string | null>;
  /** Only for an account that is on their list, and only after they were told. Noted already: it stays as old as it was. */
  note(at: Place, key: string): Promise<void>;
  /** It isn't theirs by this key any more. By another one that they showed meanwhile it stays theirs. */
  forget(at: Place, key: string): Promise<void>;
}

/** By the clock of the database. It stands beside the account on their list, so whoever takes that off the list ends it. */
export const postgresOwnAccounts = (sql: Sql): OwnAccounts => ({
  async keyOf({ userId, chainId, account }) {
    const [row] = await sql<{ own_key: string }[]>`
      SELECT own_key FROM protocol.followed_accounts
      WHERE user_id = ${userId}::uuid AND chain_id = ${chainId} AND lower(account) = ${account.toLowerCase()}
        AND own_since <= now() - make_interval(hours => ${OWN_AFTER_HOURS})`;
    return row?.own_key ?? null;
  },
  async note({ userId, chainId, account }, key) {
    await sql`
      UPDATE protocol.followed_accounts SET own_key = ${key.toLowerCase()}, own_since = now()
      WHERE user_id = ${userId}::uuid AND chain_id = ${chainId} AND lower(account) = ${account.toLowerCase()}
        AND own_key IS DISTINCT FROM ${key.toLowerCase()}`;
  },
  async forget({ userId, chainId, account }, key) {
    await sql`
      UPDATE protocol.followed_accounts SET own_was = own_key, own_key = NULL, own_since = NULL, own_ended = own_ended + 1
      WHERE user_id = ${userId}::uuid AND chain_id = ${chainId} AND lower(account) = ${account.toLowerCase()}
        AND own_key = ${key.toLowerCase()}`;
  },
});

/**
 * Whether money at this address stays its person's own: it is a protected account on their list, they have known for a day that we take it for theirs, and
 * the contract still names the key by which it is. One they merely follow, as a friend of whose it is, is none of theirs. When nobody can say it the
 * answer is no, and then what goes there is a payment like any other.
 */
export function ownAccount(deps: {
  readonly keyOf: OwnAccounts['keyOf'];
  readonly at: (chainId: number) => { readonly client: Pick<KeeperClient, 'readContract'>; readonly keeper: Address } | null;
}) {
  return async (userId: string, { chainId, to }: { readonly chainId: number; readonly to: string }): Promise<boolean> => {
    try {
      const at = deps.at(chainId);
      // Most people have no such account, and for them the network is asked nothing.
      const key = at === null ? null : await deps.keyOf({ userId, chainId, account: to });
      if (at === null || key === null) return false;
      const args: readonly [Address] = [getAddress(to)];
      const { owner } = ownerOf.parse(await at.client.readContract({ address: at.keeper, abi, functionName: 'accountOf', args }));
      return owner === key;
    } catch {
      return false;
    }
  };
}
