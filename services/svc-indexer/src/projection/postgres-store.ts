import type { Sql, TransactionSql } from 'postgres';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client/money';
import {
  amountOf,
  assertValidBlock,
  nonNegativeAmountOf,
  positiveAmountOf,
  type BookSide,
  type ChainBlock,
  type ChainToken,
  type TakerSide,
} from '../chain/source.js';
import type {
  ApplyOutcome,
  BookLevel,
  BookView,
  FillRecord,
  PositionRecord,
  ProjectionStore,
  StoredBlock,
  UnwindOutcome,
} from './store.js';
import { TRACE_NOT_RECORDED, transferOf, type AddressTxFact, type ExplorerTxCursor, type NativeMoveFact } from '../explorer/address.js';

export class PostgresProjectionStore implements ProjectionStore {
  constructor(
    private readonly sql: Sql,
    readonly chainId: number,
  ) {}

  async head(): Promise<StoredBlock | null> {
    const [row] = await this.sql<BlockRow[]>`
      SELECT chain_id, hash, parent_hash, height, status, block_time, event_count
      FROM blocks
      WHERE chain_id = ${this.chainId} AND status = 'canonical'
      ORDER BY height DESC
      LIMIT 1
    `;
    return row ? toStoredBlock(row) : null;
  }

  async blockAt(height: number): Promise<StoredBlock | null> {
    const [row] = await this.sql<BlockRow[]>`
      SELECT chain_id, hash, parent_hash, height, status, block_time, event_count
      FROM blocks
      WHERE chain_id = ${this.chainId} AND height = ${height} AND status = 'canonical'
    `;
    return row ? toStoredBlock(row) : null;
  }

  async earliestHeight(): Promise<number | null> {
    const [row] = await this.sql<Array<{ min: string | null }>>`
      SELECT MIN(height) AS min FROM blocks WHERE chain_id = ${this.chainId} AND status = 'canonical'
    `;
    return row?.min == null ? null : Number(row.min);
  }

  async explorerAddressTxs(q: { address: string; cursor?: ExplorerTxCursor; limit: number }): Promise<AddressTxFact[]> {
    const address = q.address.toLowerCase();
    const rows = await this.sql<AddressTxRow[]>`
      WITH mine AS (
        SELECT t.hash FROM explorer_txs t
        WHERE t.chain_id = ${this.chainId} AND (t.from_address = ${address} OR t.to_address = ${address})
        UNION
        SELECT tr.tx_hash FROM explorer_transfers tr
        WHERE tr.chain_id = ${this.chainId} AND (tr.from_address = ${address} OR tr.to_address = ${address})
        UNION
        SELECT i.tx_hash FROM explorer_internal_txs i
        WHERE i.chain_id = ${this.chainId} AND (i.from_address = ${address} OR i.to_address = ${address})
      )
      SELECT t.hash, b.height, b.hash AS block_hash, t.tx_index, t.from_address, t.to_address,
             t.value_wei::text AS value_wei, t.created_contract, t.fee_wei::text AS fee_wei,
             (t.fee_wei IS NULL OR t.fee_wei = t.gas_consumed * t.gas_price_wei) AS check_fee,
             t.receipt_status, t.revert_reason, b.block_time
      FROM mine m
      JOIN explorer_txs t ON t.chain_id = ${this.chainId} AND t.hash = m.hash
      JOIN blocks b ON b.chain_id = t.chain_id AND b.hash = t.block_hash AND b.status = 'canonical'
      WHERE TRUE
        ${q.cursor === undefined ? this.sql`` : this.sql`AND (b.height, t.tx_index, t.hash) < (${q.cursor.height}, ${q.cursor.index}, ${q.cursor.hash})`}
      ORDER BY b.height DESC, t.tx_index DESC, t.hash DESC
      LIMIT ${q.limit + 1}
    `;
    if (rows.length === 0) return [];
    const hashes = rows.map((r) => r.hash);
    const [transfers, calls] = await Promise.all([
      this.sql<AddressTransferRow[]>`
        SELECT tr.tx_hash, tr.token, tr.from_address, tr.to_address, tr.amount::text AS amount,
               tok.symbol, tok.name, tok.decimals
        FROM explorer_transfers tr
        LEFT JOIN explorer_tokens tok ON tok.chain_id = tr.chain_id AND tok.address = tr.token
        WHERE tr.chain_id = ${this.chainId}
          AND tr.tx_hash = ANY(${hashes}::text[])
          AND (tr.from_address = ${address} OR tr.to_address = ${address})
        ORDER BY tr.tx_hash, tr.log_index ASC
      `,
      this.#internalCalls(hashes, address),
    ]);
    const transfersByHash = new Map<string, AddressTransferRow[]>();
    for (const t of transfers) {
      let list = transfersByHash.get(t.tx_hash);
      if (!list) {
        list = [];
        transfersByHash.set(t.tx_hash, list);
      }
      list.push(t);
    }
    const callsByHash = new Map<string, InternalCallRow[]>();
    for (const c of calls) {
      let list = callsByHash.get(c.tx_hash);
      if (!list) {
        list = [];
        callsByHash.set(c.tx_hash, list);
      }
      list.push(c);
    }
    return rows.map((r) => {
      if (r.receipt_status !== 'success' && r.receipt_status !== 'failed') {
        throw new Error(`indexer.tx_status_unreadable: ${r.hash}`);
      }
      const txTransfers = transfersByHash.get(r.hash) ?? [];
      const txCalls = callsByHash.get(r.hash) ?? [];
      return {
        hash: r.hash,
        blockHeight: Number(r.height),
        blockHash: r.block_hash,
        index: r.tx_index,
        timestamp: Math.floor(new Date(r.block_time).getTime() / 1000),
        from: r.from_address,
        to: r.to_address,
        status: r.receipt_status,
        revertReason: r.revert_reason,
        transfers: txTransfers.map((t) => ({
          token: { address: t.token, symbol: t.symbol, name: t.name, decimals: t.decimals },
          from: t.from_address,
          to: t.to_address,
          amount: BigInt(t.amount),
        })),
        native: [
          ...carriedBy(r, address),
          ...txCalls.map((c) => ({ from: c.from_address, to: c.to_address, amount: BigInt(c.value_wei) })),
        ],
        feeWei: weiColumn(r.fee_wei),
        ...(r.check_fee ? { checkFee: { value: BigInt(r.value_wei) } } : {}),
      };
    });
  }

  async #internalCalls(hashes: readonly string[], address: string): Promise<InternalCallRow[]> {
    return this.sql<InternalCallRow[]>`
      SELECT tx_hash, path, kind, from_address, to_address, value_wei::text AS value_wei
      FROM explorer_internal_txs
      WHERE chain_id = ${this.chainId}
        AND tx_hash = ANY(${[...hashes]}::text[])
        AND (from_address = ${address} OR to_address = ${address})
      ORDER BY tx_hash, string_to_array(path, '.')::int[] ASC
    `;
  }

  async explorerTraced(): Promise<boolean> {
    const [row] = await this.sql<Array<{ untraced: boolean }>>`
      SELECT EXISTS (
        SELECT 1 FROM explorer_block_traces tr
        JOIN blocks b ON b.chain_id = tr.chain_id AND b.hash = tr.block_hash
        WHERE tr.chain_id = ${this.chainId} AND NOT tr.traced AND b.status = 'canonical'
      ) AS untraced
    `;
    return row?.untraced === false;
  }

  async explorerTokensUnread(limit: number): Promise<string[]> {
    const rows = await this.sql<Array<{ token: string }>>`
      SELECT DISTINCT t.token FROM explorer_transfers t
      WHERE t.chain_id = ${this.chainId}
        AND NOT EXISTS (SELECT 1 FROM explorer_tokens k WHERE k.chain_id = t.chain_id AND k.address = t.token)
      ORDER BY t.token
      LIMIT ${limit}
    `;
    return rows.map((r) => r.token);
  }

  async writeExplorerTokenFacts(tokens: readonly ChainToken[], height: number): Promise<void> {
    await this.sql.begin(async (tx) => {
      await insertExplorerTokens(tx, this.chainId, tokens, height);
    });
  }

  async applyBlock(block: ChainBlock): Promise<ApplyOutcome> {
    assertValidBlock(block);

    if (block.chainId !== this.chainId) {
      throw new Error(`indexer.wrong_chain: block chainId ${block.chainId} does not match store chainId ${this.chainId}`);
    }

    return this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(current_schema() || ':indexer.projection:' || ${String(this.chainId)})::bigint)`;
      const [prior] = await tx<Array<{ status: string; height: string; parent_hash: string }>>`
        SELECT status, height, parent_hash FROM blocks WHERE chain_id = ${this.chainId} AND hash = ${block.hash}
      `;
      const duplicate = prior?.status === 'canonical';

      if (prior && (Number(prior.height) !== block.height || prior.parent_hash !== block.parentHash)) {
        throw new Error(
          `indexer.block_hash_relocated: hash ${block.hash} is stored at height ${Number(prior.height)} parent ${prior.parent_hash} and cannot be applied at height ${block.height} parent ${block.parentHash}`,
        );
      }

      const blockTime = blockTimeForWrite(block.timestamp);

      const [headRow] = await tx<BlockRow[]>`
        SELECT chain_id, hash, parent_hash, height, status, block_time, event_count
        FROM blocks
        WHERE chain_id = ${this.chainId} AND status = 'canonical'
        ORDER BY height DESC
        LIMIT 1
      `;
      const head = headRow ? toStoredBlock(headRow) : null;
      if (head && block.height < head.height) {
        const [occupantRow] = await tx<Array<{ hash: string }>>`
          SELECT hash FROM blocks
          WHERE chain_id = ${this.chainId} AND height = ${block.height} AND status = 'canonical'
          LIMIT 1
        `;
        if (!occupantRow) {
          throw new Error(
            `indexer.height_below_tip: cannot apply height ${block.height} when canonical head is ${head.height} — unwind first if reorg, do not plant under tip`,
          );
        }
        if (occupantRow.hash !== block.hash) {
          throw new Error(
            `indexer.competing_canonical_block: height ${block.height} already holds canonical ${occupantRow.hash} — unwind first`,
          );
        }
      }
      if (block.height > 0) {
        if (head && head.height === block.height - 1 && head.hash !== block.parentHash) {
          throw new Error(
            `indexer.parent_mismatch: block ${block.height} claims parent ${block.parentHash} but canonical head is ${head.hash}`,
          );
        }
        if (head && block.height > head.height + 1) {
          throw new Error(
            `indexer.height_gap: cannot apply height ${block.height} when canonical head is ${head.height} — fill or re-index, do not jump`,
          );
        }
        const linkedToHead = head !== null && head.height === block.height - 1 && head.hash === block.parentHash;
        if (!linkedToHead && head && block.height === head.height + 1) {
          const [parentRow] = await tx<Array<{ hash: string }>>`
            SELECT hash FROM blocks
            WHERE chain_id = ${this.chainId} AND hash = ${block.parentHash}
            LIMIT 1
          `;
          if (!parentRow) {
            throw new Error(`indexer.parent_missing: block ${block.height} parents ${block.parentHash} which is not in the store`);
          }
        }
      }

      await tx`
        INSERT INTO blocks (chain_id, hash, parent_hash, height, status, block_time, event_count)
        VALUES (${this.chainId}, ${block.hash}, ${block.parentHash}, ${block.height}, 'canonical', ${blockTime}, ${block.events.length})
        ON CONFLICT (chain_id, hash) DO UPDATE
          SET status = 'canonical', event_count = EXCLUDED.event_count
      `;

      if (block.header) {
        const h = block.header;
        await tx`
          INSERT INTO explorer_block_facts (chain_id, hash, gas_consumed, gas_limit, base_fee_per_gas, miner, tx_count, size)
          VALUES (${this.chainId}, ${block.hash}, ${h.gasUsed.toString()}, ${h.gasLimit.toString()},
                  ${h.baseFeePerGas === null ? null : h.baseFeePerGas.toString()}, ${h.miner}, ${h.txCount}, ${h.size})
          ON CONFLICT (chain_id, hash) DO NOTHING
        `;
      }

      await writeExplorerTxs(tx, this.chainId, block);
      await writeExplorerTokens(tx, this.chainId, block);

      for (const event of block.events) {
        switch (event.kind) {
          case 'book_level': {
            const price = formatAmount(positiveAmountOf(event.price, 'book level price'));
            const quantity = formatAmount(nonNegativeAmountOf(event.quantity, 'book level quantity'));
            await tx`
              INSERT INTO book_levels (chain_id, market, side, price, block_height, block_hash, quantity)
              VALUES (${this.chainId}, ${event.market}, ${event.side}, ${price}, ${block.height}, ${block.hash}, ${quantity})
              ON CONFLICT (chain_id, market, side, price, block_height) DO UPDATE
                SET quantity = EXCLUDED.quantity, block_hash = EXCLUDED.block_hash
            `;
            break;
          }

          case 'fill': {
            const maker = event.maker.toLowerCase();
            const taker = event.taker.toLowerCase();
            await tx`
              INSERT INTO fills (chain_id, block_hash, log_index, block_height, market, price, quantity, taker_side, maker, taker, block_time)
              VALUES (
                ${this.chainId}, ${block.hash}, ${event.logIndex}, ${block.height}, ${event.market},
                ${formatAmount(positiveAmountOf(event.price, 'fill price'))},
                ${formatAmount(positiveAmountOf(event.quantity, 'fill quantity'))},
                ${event.takerSide}, ${maker}, ${taker}, ${blockTime}
              )
              ON CONFLICT (chain_id, block_hash, log_index) DO NOTHING
            `;
            break;
          }

          case 'position': {
            const account = event.account.toLowerCase();
            await tx`
              INSERT INTO positions (chain_id, market, account, block_height, block_hash, size, entry_price)
              VALUES (
                ${this.chainId}, ${event.market}, ${account}, ${block.height}, ${block.hash},
                ${formatAmount(amountOf(event.size, 'position size'))},
                ${formatAmount(nonNegativeAmountOf(event.entryPrice, 'position entry price'))}
              )
              ON CONFLICT (chain_id, market, account, block_height) DO UPDATE
                SET size = EXCLUDED.size, entry_price = EXCLUDED.entry_price, block_hash = EXCLUDED.block_hash
            `;
            break;
          }
        }
      }

      return { duplicate, eventsApplied: block.events.length };
    }) as Promise<ApplyOutcome>;
  }

  async unwindTo(height: number): Promise<UnwindOutcome> {
    return this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(current_schema() || ':indexer.projection:' || ${String(this.chainId)})::bigint)`;
      const orphaned = await tx`
        UPDATE blocks SET status = 'orphaned'
        WHERE chain_id = ${this.chainId} AND height >= ${height} AND status = 'canonical'
      `;
      const levels = await tx`DELETE FROM book_levels WHERE chain_id = ${this.chainId} AND block_height >= ${height}`;
      const fills = await tx`DELETE FROM fills WHERE chain_id = ${this.chainId} AND block_height >= ${height}`;
      const positions = await tx`DELETE FROM positions WHERE chain_id = ${this.chainId} AND block_height >= ${height}`;

      return {
        blocksOrphaned: orphaned.count,
        bookLevelsRemoved: levels.count,
        fillsRemoved: fills.count,
        positionsRemoved: positions.count,
      };
    }) as Promise<UnwindOutcome>;
  }

  async prune(throughHeight: number): Promise<number> {
    return this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtext(current_schema() || ':indexer.projection:' || ${String(this.chainId)})::bigint)`;
      const levels = await tx`
        DELETE FROM book_levels bl
        WHERE bl.chain_id = ${this.chainId}
          AND bl.block_height <= ${throughHeight}
          AND EXISTS (
            SELECT 1 FROM book_levels n
            WHERE n.chain_id = bl.chain_id AND n.market = bl.market AND n.side = bl.side
              AND n.price = bl.price
              AND n.block_height > bl.block_height AND n.block_height <= ${throughHeight}
          )
      `;

      const positions = await tx`
        DELETE FROM positions p
        WHERE p.chain_id = ${this.chainId}
          AND p.block_height <= ${throughHeight}
          AND EXISTS (
            SELECT 1 FROM positions n
            WHERE n.chain_id = p.chain_id AND n.market = p.market AND n.account = p.account
              AND n.block_height > p.block_height AND n.block_height <= ${throughHeight}
          )
      `;

      return levels.count + positions.count;
    }) as Promise<number>;
  }

  async book(market: string, depth: number, atHeight?: number): Promise<BookView> {
    return this.sql.begin('isolation level repeatable read read only', async (tx) => {
      const [headRow] = await tx<BlockRow[]>`
        SELECT chain_id, hash, parent_hash, height, status, block_time, event_count
        FROM blocks
        WHERE chain_id = ${this.chainId} AND status = 'canonical'
        ORDER BY height DESC
        LIMIT 1
      `;
      const head = headRow ? toStoredBlock(headRow) : null;
      const height = atHeight === undefined ? (head?.height ?? null) : atHeight;
      let asOf: StoredBlock | null = null;
      if (height !== null) {
        if (head && head.height === height) {
          asOf = head;
        } else {
          const [row] = await tx<BlockRow[]>`
            SELECT chain_id, hash, parent_hash, height, status, block_time, event_count
            FROM blocks
            WHERE chain_id = ${this.chainId} AND height = ${height} AND status = 'canonical'
          `;
          asOf = row ? toStoredBlock(row) : null;
        }
      }
      if (!asOf) {
        return { market, chainId: this.chainId, asOfHeight: null, asOfHash: null, bids: [], asks: [] } satisfies BookView;
      }
      const bids = await this.#side(tx, market, 'bid', depth, asOf.height);
      const asks = await this.#side(tx, market, 'ask', depth, asOf.height);
      return { market, chainId: this.chainId, asOfHeight: asOf.height, asOfHash: asOf.hash, bids, asks } satisfies BookView;
    }) as Promise<BookView>;
  }

  async #side(q: TransactionSql, market: string, side: BookSide, depth: number, atHeight: number): Promise<BookLevel[]> {
    const rows =
      side === 'bid'
        ? await q<LevelRow[]>`
            SELECT price, quantity FROM (
              SELECT DISTINCT ON (price) price, quantity
              FROM book_levels
              WHERE chain_id = ${this.chainId} AND market = ${market} AND side = 'bid' AND block_height <= ${atHeight}
              ORDER BY price, block_height DESC
            ) current
            WHERE quantity > 0
            ORDER BY price DESC
            LIMIT ${depth}
          `
        : await q<LevelRow[]>`
            SELECT price, quantity FROM (
              SELECT DISTINCT ON (price) price, quantity
              FROM book_levels
              WHERE chain_id = ${this.chainId} AND market = ${market} AND side = 'ask' AND block_height <= ${atHeight}
              ORDER BY price, block_height DESC
            ) current
            WHERE quantity > 0
            ORDER BY price ASC
            LIMIT ${depth}
          `;

    return rows.map((row) => ({ price: parseAmount(row.price), quantity: parseAmount(row.quantity) }));
  }

  async recentFills(market: string, limit: number): Promise<readonly FillRecord[]> {
    const rows = await this.sql<FillRow[]>`
      SELECT f.block_height, f.block_hash, f.log_index, f.market, f.price, f.quantity, f.taker_side, f.maker, f.taker, f.block_time
      FROM fills f
      INNER JOIN blocks b
        ON b.chain_id = f.chain_id AND b.hash = f.block_hash AND b.status = 'canonical'
      WHERE f.chain_id = ${this.chainId} AND f.market = ${market}
      ORDER BY f.block_height DESC, f.log_index DESC
      LIMIT ${limit}
    `;
    return rows.map(toFill);
  }

  async fillsForAccount(account: string, limit: number): Promise<readonly FillRecord[]> {
    const rows = await this.sql<FillRow[]>`
      SELECT f.block_height, f.block_hash, f.log_index, f.market, f.price, f.quantity, f.taker_side, f.maker, f.taker, f.block_time
      FROM fills f
      INNER JOIN blocks b
        ON b.chain_id = f.chain_id AND b.hash = f.block_hash AND b.status = 'canonical'
      WHERE f.chain_id = ${this.chainId} AND (lower(f.maker) = lower(${account}) OR lower(f.taker) = lower(${account}))
      ORDER BY f.block_height DESC, f.log_index DESC
      LIMIT ${limit}
    `;
    return rows.map(toFill);
  }

  async position(market: string, account: string): Promise<PositionRecord | null> {
    const [row] = await this.sql<PositionRow[]>`
      SELECT DISTINCT ON (market, account) market, account, size, entry_price, block_height, block_hash
      FROM positions
      WHERE chain_id = ${this.chainId} AND market = ${market} AND lower(account) = lower(${account})
      ORDER BY market, account, block_height DESC
    `;
    return row ? toPosition(row) : null;
  }
}

interface BlockRow {
  chain_id: number;
  hash: string;
  parent_hash: string;
  height: string;
  status: string;
  block_time: Date | string;
  event_count: number;
}

interface LevelRow {
  price: string;
  quantity: string;
}

interface FillRow {
  block_height: string;
  block_hash: string;
  log_index: number;
  market: string;
  price: string;
  quantity: string;
  taker_side: string;
  maker: string;
  taker: string;
  block_time: Date | string;
}

interface PositionRow {
  market: string;
  account: string;
  size: string;
  entry_price: string;
  block_height: string;
  block_hash: string;
}

function toStoredBlock(row: BlockRow): StoredBlock {
  return {
    chainId: row.chain_id,
    height: Number(row.height),
    hash: row.hash,
    parentHash: row.parent_hash,
    status: row.status === 'orphaned' ? 'orphaned' : 'canonical',
    blockTime: blockTimeFromRow(row.block_time),
    eventCount: row.event_count,
  };
}

function toFill(row: FillRow): FillRecord {
  return {
    blockHeight: Number(row.block_height),
    blockHash: row.block_hash,
    logIndex: row.log_index,
    market: row.market,
    price: parseAmount(row.price),
    quantity: parseAmount(row.quantity),
    takerSide: row.taker_side as TakerSide,
    maker: row.maker,
    taker: row.taker,
    blockTime: blockTimeFromRow(row.block_time),
  };
}

function blockTimeForWrite(timestampSeconds: number): string {
  const at = new Date(timestampSeconds * 1000);
  if (Number.isNaN(at.getTime())) {
    throw new Error(`indexer.block_time_unreadable: unix seconds ${timestampSeconds}`);
  }
  return at.toISOString();
}

function blockTimeFromRow(value: Date | string): Date {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new Error('indexer.block_time_unreadable');
    return value;
  }
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) throw new Error(`indexer.block_time_unreadable: ${value}`);
  return at;
}

function toPosition(row: PositionRow): PositionRecord {
  return {
    market: row.market,
    account: row.account,
    size: parseAmount(row.size) as Amount,
    entryPrice: parseAmount(row.entry_price),
    blockHeight: Number(row.block_height),
    blockHash: row.block_hash,
  };
}

interface AddressTxRow {
  hash: string;
  height: string;
  block_hash: string;
  tx_index: number;
  from_address: string;
  to_address: string | null;
  value_wei: string;
  fee_wei: string | null;
  check_fee: boolean | null;
  created_contract: string | null;
  receipt_status: string;
  revert_reason: string | null;
  block_time: Date;
}

/** The coin the transaction itself carried from or to `address`. A failed one gave it back, so it moved nothing. */
function carriedBy(row: AddressTxRow, address: string): NativeMoveFact[] {
  const amount = BigInt(row.value_wei);
  const to = row.to_address ?? row.created_contract;
  if (row.receipt_status !== 'success' || amount === 0n || to === null) return [];
  return row.from_address === address || to === address ? [{ from: row.from_address, to, amount }] : [];
}

interface AddressTransferRow {
  tx_hash: string;
  token: string;
  from_address: string;
  to_address: string;
  amount: string;
  symbol: string | null;
  name: string | null;
  decimals: number | null;
}

interface InternalCallRow {
  tx_hash: string;
  path: string;
  kind: string;
  from_address: string;
  to_address: string;
  value_wei: string;
}

function weiColumn(value: string | null): bigint | null {
  if (value === null) return null;
  return BigInt(value);
}

async function writeExplorerTxs(sql: TransactionSql, chainId: number, block: ChainBlock): Promise<void> {
  if (!block.transactions) return;
  const hashes = block.transactions.map((row) => row.hash.toLowerCase());
  await sql`
    DELETE FROM explorer_txs
    WHERE chain_id = ${chainId}
      AND (
        block_hash = ${block.hash}
        ${hashes.length > 0 ? sql`OR hash = ANY(${hashes}::text[])` : sql``}
      )
  `;
  for (const row of block.transactions) {
    await sql`
      INSERT INTO explorer_txs (
        chain_id, hash, block_hash, tx_index, from_address, to_address, value_wei, nonce,
        gas_limit, gas_price_wei, gas_consumed, fee_wei, receipt_status, revert_reason, input_data, created_contract
      ) VALUES (
        ${chainId}, ${row.hash.toLowerCase()}, ${block.hash}, ${row.index}, ${row.from.toLowerCase()},
        ${row.to === null ? null : row.to.toLowerCase()}, ${row.valueWei.toString()}, ${row.nonce},
        ${row.gasLimit.toString()}, ${row.gasPriceWei === null ? null : row.gasPriceWei.toString()},
        ${row.gasConsumed === null ? null : row.gasConsumed.toString()}, ${row.feeWei?.toString() ?? null}, ${row.status}, ${row.revertReason},
        ${row.input}, ${row.createdContract === null ? null : row.createdContract.toLowerCase()}
      )
    `;
    for (const log of row.logs) {
      await sql`
        INSERT INTO explorer_tx_logs (chain_id, tx_hash, log_index, address, topics, data)
        VALUES (
          ${chainId}, ${row.hash.toLowerCase()}, ${log.logIndex}, ${log.address.toLowerCase()},
          ${JSON.stringify(log.topics.map((topic) => topic.toLowerCase()))}, ${log.data}
        )
      `;
      const transfer = transferOf(log);
      if (transfer) {
        await sql`
          INSERT INTO explorer_transfers (chain_id, tx_hash, log_index, token, from_address, to_address, amount)
          VALUES (
            ${chainId}, ${row.hash.toLowerCase()}, ${transfer.logIndex}, ${transfer.token}, ${transfer.from},
            ${transfer.to}, ${transfer.amount.toString()}
          )
        `;
      }
    }
  }
  await writeExplorerInternal(sql, chainId, block);
}

const INTERNAL_ROWS_PER_INSERT = 5000;

async function writeExplorerInternal(sql: TransactionSql, chainId: number, block: ChainBlock): Promise<void> {
  const internal =
    block.internal ?? ((block.transactions?.length ?? 0) > 0 ? { read: false as const, reason: TRACE_NOT_RECORDED } : undefined);
  if (!internal) return;
  if (internal.read && internal.calls.length > 0) {
    const rows = internal.calls.map((call) => ({
      chain_id: chainId,
      tx_hash: call.txHash.toLowerCase(),
      path: call.path,
      kind: call.kind,
      from_address: call.from.toLowerCase(),
      to_address: call.to.toLowerCase(),
      value_wei: call.valueWei.toString(),
    }));
    for (let at = 0; at < rows.length; at += INTERNAL_ROWS_PER_INSERT) {
      const chunk = rows.slice(at, at + INTERNAL_ROWS_PER_INSERT);
      await sql`INSERT INTO explorer_internal_txs ${sql(chunk, 'chain_id', 'tx_hash', 'path', 'kind', 'from_address', 'to_address', 'value_wei')}`;
    }
  }
  await sql`
    INSERT INTO explorer_block_traces (chain_id, block_hash, traced, reason)
    VALUES (${chainId}, ${block.hash}, ${internal.read}, ${internal.read ? null : internal.reason})
    ON CONFLICT (chain_id, block_hash) DO UPDATE SET traced = EXCLUDED.traced, reason = EXCLUDED.reason
  `;
}

async function writeExplorerTokens(sql: TransactionSql, chainId: number, block: ChainBlock): Promise<void> {
  await insertExplorerTokens(sql, chainId, block.tokens ?? [], block.height);
}

async function insertExplorerTokens(sql: TransactionSql, chainId: number, tokens: readonly ChainToken[], height: number): Promise<void> {
  for (const token of tokens) {
    await sql`
      INSERT INTO explorer_tokens (chain_id, address, symbol, name, decimals, read_at_height)
      VALUES (${chainId}, ${token.address.toLowerCase()}, ${token.symbol}, ${token.name}, ${token.decimals}, ${height})
      ON CONFLICT (chain_id, address) DO NOTHING
    `;
  }
}
