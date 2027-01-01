import type { Sql } from 'postgres';
import { getAddress } from 'viem';
import type { Followed, FollowStore } from './warnings.js';

interface Row {
  user_id: string;
  chain_id: string;
  account: string;
  seen_block: string;
  silence_said: string | null;
  created_at: Date | string;
  keys: string[];
  own_key: string | null;
  own_was: string | null;
  own_ended: number;
}
const toFollowed = (row: Row): Followed => ({
  userId: row.user_id,
  chainId: Number(row.chain_id),
  account: getAddress(row.account),
  seenBlock: BigInt(row.seen_block),
  silenceSaid: row.silence_said,
  createdAt: new Date(row.created_at),
  keys: row.keys.map((one) => getAddress(one)),
  own: row.own_key === null ? null : getAddress(row.own_key),
  ownWas: row.own_was === null ? null : getAddress(row.own_was),
  ownEnded: row.own_ended,
});

export function postgresFollowStore(sql: Sql): FollowStore {
  return {
    async add({ userId, chainId, account, seenBlock, sinceBlock, key }, most) {
      await sql`
      INSERT INTO protocol.followed_accounts (user_id, chain_id, account, seen_block, since_block)
      SELECT ${userId}::uuid, ${chainId}::bigint, ${account}::text, ${seenBlock.toString()}::bigint, ${sinceBlock.toString()}::bigint
      WHERE (SELECT count(*) FROM protocol.followed_accounts WHERE user_id = ${userId}) < ${most}
      ON CONFLICT DO NOTHING`;
      if (key !== null) {
        // The newest few: every one was theirs once, and a claim for a new key can still end with the old one.
        await sql`
        UPDATE protocol.followed_accounts SET keys = (array_append(array_remove(keys, ${key}::text), ${key}::text))[greatest(cardinality(array_remove(keys, ${key}::text)) - 3, 1):]
        WHERE user_id = ${userId} AND chain_id = ${chainId} AND account = ${account}`;
      }
      const [row] = await sql`
      SELECT 1 FROM protocol.followed_accounts WHERE user_id = ${userId} AND chain_id = ${chainId} AND account = ${account}`;
      return row !== undefined;
    },

    async remove({ userId, chainId, account }) {
      await sql`
      DELETE FROM protocol.followed_accounts WHERE user_id = ${userId} AND chain_id = ${chainId} AND account = ${account}`;
    },

    async of(userId) {
      const rows = await sql<Row[]>`
      SELECT user_id, chain_id, account, seen_block, silence_said, created_at, keys, own_key, own_was, own_ended FROM protocol.followed_accounts
      WHERE user_id = ${userId} ORDER BY created_at, chain_id, account`;
      return rows.map(toFollowed);
    },

    async on(chainId) {
      const rows = await sql<Row[]>`
      SELECT user_id, chain_id, account, seen_block, silence_said, created_at, keys, own_key, own_was, own_ended FROM protocol.followed_accounts
      WHERE chain_id = ${chainId}`;
      return rows.map(toFollowed);
    },

    async since(chainId, account) {
      const [row] = await sql<{ since: string | null }[]>`
      SELECT min(since_block) AS since FROM protocol.followed_accounts WHERE chain_id = ${chainId} AND account = ${account}`;
      return row?.since ? BigInt(row.since) : null;
    },

    async told(rows, block) {
      const [chainId] = rows.map((row) => row.chainId);
      if (chainId === undefined) return;
      // Somebody who began to follow while this round ran wasn't told, so only the rows of this round move on.
      await sql`
      UPDATE protocol.followed_accounts AS f SET seen_block = ${block.toString()}::bigint
      FROM unnest(${rows.map((row) => row.userId)}::uuid[], ${rows.map((row) => row.account)}::text[]) AS r(user_id, account)
      WHERE f.chain_id = ${chainId} AND f.user_id = r.user_id AND f.account = r.account AND f.seen_block < ${block.toString()}::bigint`;
    },

    async saidSilence({ userId, chainId, account }, said) {
      await sql`
      UPDATE protocol.followed_accounts SET silence_said = ${said}
      WHERE user_id = ${userId} AND chain_id = ${chainId} AND account = ${account}`;
    },
  };
}
