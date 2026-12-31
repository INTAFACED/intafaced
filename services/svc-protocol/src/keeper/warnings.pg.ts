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
}
const toFollowed = (row: Row): Followed => ({
  userId: row.user_id,
  chainId: Number(row.chain_id),
  account: getAddress(row.account),
  seenBlock: BigInt(row.seen_block),
  silenceSaid: row.silence_said,
  createdAt: new Date(row.created_at),
  keys: row.keys.map((one) => getAddress(one)),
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
        // Shown again it is as old as it was.
        await sql`
        INSERT INTO protocol.shown_keys (user_id, chain_id, key) VALUES (${userId}, ${chainId}, ${key.toLowerCase()}) ON CONFLICT DO NOTHING`;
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
      // In one step, so that no moment is without them. As the oldest: the newest five stay, and an account's own come first.
      await sql`
      WITH gone AS (
        DELETE FROM protocol.followed_accounts WHERE user_id = ${userId} AND chain_id = ${chainId} AND account = ${account} RETURNING keys
      )
      UPDATE protocol.followed_accounts AS f SET keys = (
        SELECT every.keys[greatest(cardinality(every.keys) - 4, 1):] FROM (
          SELECT ARRAY(SELECT key FROM unnest(gone.keys) WITH ORDINALITY AS k(key, n) WHERE key <> ALL (f.keys) ORDER BY n) || f.keys AS keys
        ) AS every
      )
      FROM gone WHERE f.user_id = ${userId} AND f.chain_id = ${chainId} AND f.account <> ${account}`;
    },

    async of(userId) {
      const rows = await sql<Row[]>`
      SELECT user_id, chain_id, account, seen_block, silence_said, created_at, keys FROM protocol.followed_accounts
      WHERE user_id = ${userId} ORDER BY created_at, chain_id, account`;
      return rows.map(toFollowed);
    },

    async on(chainId) {
      const rows = await sql<Row[]>`
      SELECT user_id, chain_id, account, seen_block, silence_said, created_at, keys FROM protocol.followed_accounts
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
