import type { Address } from 'viem';
import type { App } from './app.js';
import { transact, type CountedRow, type Db } from './db.js';
import type { Block, Happened, Head } from './network.js';

/** So many blocks are asked for at once. */
const PAGE = 5_000n;

const blockOf = (row: CountedRow): Head => ({
  newest: { number: row.head_block, hash: row.head_hash, time: row.head_time },
  final: { number: row.final_block, hash: row.final_hash, time: row.final_time },
});
/** The blocks that everything in `runs` and `flows` was read up to. Null: nothing has been read yet. */
export async function countedTo(db: Db): Promise<Head | null> {
  const [row] = await db<CountedRow[]>`SELECT * FROM counted`;
  return row ? blockOf(row) : null;
}

/**
 * Writes down what our contract and the pools did since the last round. Everything after the last block that nothing can take back is thrown away and read
 * anew, so a block that the network takes back takes with it what it showed.
 *
 * What we know is read before the network is asked. So whoever finds it unchanged at the end has asked later than whoever wrote it, and our books never go
 * back to an older look of another service of ours.
 */
export async function count(app: App): Promise<void> {
  const { sql, network, settings, log } = app;
  const known = await countedTo(sql);
  const head = await network.head();
  let from = BigInt(settings.env.SAVINGS_FROM_BLOCK);
  let anew = false;
  if (known !== null) {
    // A node that is behind shows less than we know already. The next one may be better.
    if (head.final.number < known.final.number) throw new Error('this node is behind what was final before');
    anew = (await network.blockAt(known.final.number)).hash !== known.final.hash;
    if (anew) log.error({ block: String(known.final.number) }, 'the network isn’t the one we counted, so everything is counted anew');
    else from = known.final.number + 1n;
  }
  const pools = (await sql<{ pool: Address }[]>`SELECT DISTINCT pool FROM people`).map((row) => row.pool);
  const all: Happened[] = [];
  for (let at = from; at <= head.newest.number; at += PAGE) {
    const last = at + PAGE - 1n;
    all.push(...(await network.happened(pools, { fromBlock: at, toBlock: last < head.newest.number ? last : head.newest.number })));
  }
  const times = new Map<bigint, Block>();
  for (const { block } of all) if (!times.has(block)) times.set(block, await network.blockAt(block));
  // Read in several questions. If the end of it still stands, all of it is of one branch.
  if ((await network.blockAt(head.newest.number)).hash !== head.newest.hash)
    throw new Error('the network replaced its newest blocks meanwhile');
  const timeOf = (block: bigint): bigint => times.get(block)?.time ?? 0n;

  await transact(sql, async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended('savings:counting', 0))`;
    const now = await countedTo(tx);
    // Another service of ours was faster. What it wrote is as good.
    if (now?.final.hash !== known?.final.hash || now?.newest.hash !== known?.newest.hash) return;
    for (const table of ['runs', 'flows', 'losses']) await tx`DELETE FROM ${tx(table)} WHERE block >= ${anew ? 0n : from}`;
    for (const one of all) {
      if (one.kind === 'run')
        await tx`INSERT INTO runs (run, wallet, way, units, tx, block, at)
          VALUES (${one.run}, ${one.wallet}, ${one.way}, ${one.units.toString()}, ${one.tx}, ${one.block}, ${timeOf(one.block)})`;
      else if (one.kind === 'flow')
        await tx`INSERT INTO flows (block, log, pool, wallet, kind, units, shares)
          VALUES (${one.block}, ${one.log}, ${one.pool}, ${one.wallet}, ${one.is}, ${one.units.toString()}, ${one.shares.toString()})`;
      else
        await tx`INSERT INTO losses (block, log, pool, units, at)
          VALUES (${one.block}, ${one.log}, ${one.pool}, ${one.units.toString()}, ${timeOf(one.block)})`;
    }
    // Whoever waits for something of it has it from now on, and has it no more once its block is taken back.
    await tx`UPDATE fills f SET came_at = now() FROM moves m JOIN runs r ON r.run = m.run AND r.wallet = m.wallet AND r.way = m.way
      WHERE f.move_id = m.id AND f.came_at IS NULL AND r.block >= ${anew ? 0n : from}`;
    await tx`UPDATE fills f SET came_at = NULL FROM moves m WHERE f.move_id = m.id AND f.came_at > now() - interval '1 day'
      AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.run = m.run AND r.wallet = m.wallet AND r.way = m.way)`;
    const { newest, final } = head;
    const row = {
      final_block: final.number,
      final_hash: final.hash,
      final_time: final.time,
      head_block: newest.number,
      head_hash: newest.hash,
      head_time: newest.time,
    };
    await tx`INSERT INTO counted ${tx(row)} ON CONFLICT (one) DO UPDATE SET ${tx(row)}`;
  });
}

export interface Flows {
  readonly putIn: bigint;
  readonly takenOut: bigint;
  readonly shares: bigint;
  /** Shares that came by hand, and those that went. The same ones coming and going at two prices don't cancel out. */
  readonly byHand: bigint;
}
/** Up to this block, or all that we counted. */
export async function flowsOf(
  db: Db,
  { wallet, pool }: { readonly wallet: Address; readonly pool: Address },
  upTo?: bigint,
): Promise<Flows> {
  const [row] = await db<{ put_in: string; taken_out: string; shares: string; by_hand: string }[]>`
    SELECT coalesce(sum(units) FILTER (WHERE kind = 'in'), 0)::text AS put_in, coalesce(sum(units) FILTER (WHERE kind = 'out'), 0)::text AS taken_out,
      coalesce(sum(shares), 0)::text AS shares, coalesce(sum(abs(shares)) FILTER (WHERE kind = 'gift'), 0)::text AS by_hand
    FROM flows WHERE wallet = ${wallet} AND pool = ${pool} ${upTo === undefined ? db`` : db`AND block <= ${upTo}`}`;
  if (!row) throw new Error('a sum without a row');
  return { putIn: BigInt(row.put_in), takenOut: BigInt(row.taken_out), shares: BigInt(row.shares), byHand: BigInt(row.by_hand) };
}
/** When a loan was last lost while they had shares. */
export async function lostAt(db: Db, wallet: Address, pool: Address): Promise<bigint | null> {
  const [row] = await db<{ at: bigint }[]>`
    SELECT l.at FROM losses l WHERE l.pool = ${pool}
      AND (SELECT coalesce(sum(f.shares), 0) FROM flows f WHERE f.wallet = ${wallet} AND f.pool = ${pool} AND (f.block, f.log) < (l.block, l.log)) > 0
    ORDER BY l.block DESC, l.log DESC LIMIT 1`;
  return row?.at ?? null;
}
