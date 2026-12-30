import type { Sql } from 'postgres';
import { getAddress } from 'viem';
import type { Hex } from 'viem';
import type { VouchStore } from './vouch.js';

const isHex = (value: string): value is Hex => value.startsWith('0x');

/** The column is called `round`, as it was before guardians signed the number of the claim. */
export function postgresVouchStore(sql: Sql): VouchStore {
  return {
    async add({ chainId, account, newOwner, overrules, claim, deadline }, { signer, signature }, most) {
      await sql`DELETE FROM protocol.recovery_signatures WHERE deadline < extract(epoch FROM now()) - 86400`;
      // One that they signed anew takes the place of the one before.
      const rows = await sql`
      INSERT INTO protocol.recovery_signatures (chain_id, account, new_owner, overrules, round, deadline, signer, signature)
      SELECT ${chainId}::bigint, ${account}::text, ${newOwner}::text, ${overrules}::boolean, ${claim}::numeric, ${deadline}::bigint, ${signer}::text, ${signature}::text
      WHERE (
        SELECT count(*) FROM protocol.recovery_signatures
        WHERE chain_id = ${chainId} AND account = ${account} AND signer = ${signer}
          AND NOT (new_owner = ${newOwner} AND overrules = ${overrules} AND round = ${claim}::numeric AND deadline = ${deadline})
      ) < ${most}
      ON CONFLICT (chain_id, account, new_owner, overrules, round, deadline, signer) DO UPDATE SET signature = EXCLUDED.signature
      RETURNING signer`;
      return rows.length === 1;
    },
    async of({ chainId, account, newOwner, overrules, claim, deadline }) {
      const rows = await sql<{ signer: string; signature: string }[]>`
      SELECT signer, signature FROM protocol.recovery_signatures
      WHERE chain_id = ${chainId} AND account = ${account} AND new_owner = ${newOwner} AND overrules = ${overrules} AND round = ${claim}::numeric AND deadline = ${deadline}`;
      return rows.flatMap(({ signer, signature }) => (isHex(signature) ? [{ signer: getAddress(signer), signature }] : []));
    },
    async asking(chainId, newOwner, now) {
      const rows = await sql<{ account: string; overrules: boolean; deadline: string }[]>`
      SELECT DISTINCT account, overrules, deadline FROM protocol.recovery_signatures
      WHERE chain_id = ${chainId} AND new_owner = ${newOwner} AND deadline > ${now} ORDER BY deadline DESC LIMIT 20`;
      return rows.map((one) => ({ account: getAddress(one.account), overrules: one.overrules, deadline: Number(one.deadline) }));
    },
  };
}
