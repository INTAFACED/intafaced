import type { Sql } from 'postgres';
import { getAddress, type Address } from 'viem';
import { z } from 'zod';
import { loadArtifact } from '../chain/artifacts.js';
import type { KeeperClient } from './look.js';

const { abi } = loadArtifact('AccountKeeper');
const ownerOf = z.object({ owner: z.string().transform((value) => value.toLowerCase()) });

/** As long as a higher limit waits. So whoever sits in front of somebody's open app gets round no limit with an account of their own. */
const SHOWN_FOR_HOURS = 24;

/** The keys, in small letters, that this person showed as theirs on that network at least a day ago. */
export type KeysShown = (userId: string, chainId: number) => Promise<readonly string[]>;
/** By the clock of the database, which wrote down when they were shown. */
export const postgresKeysShown =
  (sql: Sql): KeysShown =>
  async (userId, chainId) =>
    (
      await sql<{ key: string }[]>`
      SELECT key FROM protocol.shown_keys
      WHERE user_id = ${userId}::uuid AND chain_id = ${chainId} AND shown_at <= now() - make_interval(hours => ${SHOWN_FOR_HOURS})`
    ).map(({ key }) => key);

/**
 * Whether money at this address stays its person's own: the contract names it as a protected account, and the key that owns it now is one they showed long
 * enough ago. Only that key can have made it or taken it over. An account they merely follow, as a friend of whose it is, is none of theirs. When nobody
 * can say it the answer is no, and then what goes there is a payment like any other.
 */
export function ownAccount(deps: {
  readonly shown: KeysShown;
  readonly at: (chainId: number) => { readonly client: Pick<KeeperClient, 'readContract'>; readonly keeper: Address } | null;
}) {
  return async (userId: string, { chainId, to }: { readonly chainId: number; readonly to: string }): Promise<boolean> => {
    try {
      const at = deps.at(chainId);
      // Most people have no such key, and for them the network is asked nothing.
      const keys = at === null ? [] : await deps.shown(userId, chainId);
      if (at === null || keys.length === 0) return false;
      const args: readonly [Address] = [getAddress(to)];
      const { owner } = ownerOf.parse(await at.client.readContract({ address: at.keeper, abi, functionName: 'accountOf', args }));
      return keys.includes(owner);
    } catch {
      return false;
    }
  };
}
