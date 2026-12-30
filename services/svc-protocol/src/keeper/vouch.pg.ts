import type { Sql } from 'postgres';
import { getAddress } from 'viem';
import type { Hex } from 'viem';
import type { VouchStore } from './vouch.js';

const isHex = (value: string): value is Hex => value.startsWith('0x');

export function postgresVouchStore(sql: Sql): VouchStore {
  return {
    async add({ chainId, account, newOwner, round, deadline }, { signer, signature }, most) {
      await sql`DELETE FROM protocol.recovery_signatures WHERE deadline < extract(epoch FROM now()) - 86400`;
      // One that they signed anew takes the place of the one before.
      const rows = await sql`
      INSERT INTO protocol.recovery_signatures (chain_id, account, new_owner, round, deadline, signer, signature)
      SELECT ${chainId}::bigint, ${account}::text, ${newOwner}::text, ${round}::numeric, ${deadline}::bigint, ${signer}::text, ${signature}::text
      WHERE (
        SELECT count(*) FROM protocol.recovery_signatures
        WHERE chain_id = ${chainId} AND account = ${account} AND signer = ${signer}
          AND NOT (new_owner = ${newOwner} AND round = ${round}::numeric AND deadline = ${deadline})
      ) < ${most}
      ON CONFLICT (chain_id, account, new_owner, round, deadline, signer) DO UPDATE SET signature = EXCLUDED.signature
      RETURNING signer`;
      return rows.length === 1;
    },
    async of({ chainId, account, newOwner, round, deadline }) {
      const rows = await sql<{ signer: string; signature: string }[]>`
      SELECT signer, signature FROM protocol.recovery_signatures
      WHERE chain_id = ${chainId} AND account = ${account} AND new_owner = ${newOwner} AND round = ${round}::numeric AND deadline = ${deadline}`;
      return rows.flatMap(({ signer, signature }) => (isHex(signature) ? [{ signer: getAddress(signer), signature }] : []));
    },
  };
}
