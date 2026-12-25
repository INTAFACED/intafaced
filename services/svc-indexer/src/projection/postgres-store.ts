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
  type ChainTx,
  type ChainTxLog,
  type TakerSide,
} from '../chain/source.js';
import {
  finalizedHeightOf,
  type ApplyOutcome,
  type BookLevel,
  type BookView,
  type FillRecord,
  type PositionRecord,
  type ProjectionStore,
  type StoredBlock,
  type UnwindOutcome,
} from './store.js';
import type { ExplorerBlockFact } from '../explorer/blocks.js';
import type { ExplorerTxCursor, ExplorerTxListFact, IndexedExplorerTx } from '../explorer/tx.js';
import {
  TRACE_NOT_RECORDED,
  transferOf,
  type AddressInternalFact,
  type AddressTxFact,
  type NativeMoveFact,
  type BlockMarkFact,
  type TokenFact,
  type TraceGapsFact,
} from '../explorer/address.js';
import {
  poolCreatedOf,
  swapOf,
  syncOf,
  type CandleFact,
  type PoolCursor,
  type PoolFact,
  type PoolSwapFact,
  type PoolVolumeFact,
  type SwapCursor,
} from '../explorer/pools.js';

interface ExplorerFactRow {
  height: string;
  hash: string;
  gas_consumed: string;
  gas_limit: string;
  base_fee_per_gas: string | null;
  miner: string;
  tx_count: number;
  size: number;
  block_time: Date;
  status: string;
}
const EXPLORER_COLS =
  'b.height, b.hash, f.gas_consumed::text AS gas_consumed, f.gas_limit::text AS gas_limit, f.base_fee_per_gas::text AS base_fee_per_gas, f.miner, f.tx_count, f.size, b.block_time, b.status';
const EXPLORER_FROM = 'FROM explorer_block_facts f JOIN blocks b ON b.chain_id = f.chain_id AND b.hash = f.hash';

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

  async explorerBlocks(q: { cursor?: number; limit: number }): Promise<ExplorerBlockFact[]> {
    const rows = await this.sql<ExplorerFactRow[]>`
      SELECT ${this.sql.unsafe(EXPLORER_COLS)} ${this.sql.unsafe(EXPLORER_FROM)}
      WHERE f.chain_id = ${this.chainId} ${q.cursor === undefined ? this.sql`` : this.sql`AND b.height < ${q.cursor}`}
      ORDER BY b.height DESC, (b.status = 'orphaned') ASC, b.hash ASC
      LIMIT ${q.limit + 1}
    `;
    return rows.map((r) => this.#fact(r));
  }

  async explorerAtHeight(height: number): Promise<ExplorerBlockFact[]> {
    const rows = await this.sql<ExplorerFactRow[]>`
      SELECT ${this.sql.unsafe(EXPLORER_COLS)} ${this.sql.unsafe(EXPLORER_FROM)}
      WHERE f.chain_id = ${this.chainId} AND b.height = ${height}
      ORDER BY (b.status = 'orphaned') ASC, b.hash ASC
    `;
    return rows.map((r) => this.#fact(r));
  }

  async explorerBlock(q: { height: number } | { hash: string }): Promise<ExplorerBlockFact | null> {
    const where = 'hash' in q ? this.sql`AND b.hash = ${q.hash}` : this.sql`AND b.height = ${q.height}`;
    const [row] = await this.sql<ExplorerFactRow[]>`
      SELECT ${this.sql.unsafe(EXPLORER_COLS)} ${this.sql.unsafe(EXPLORER_FROM)}
      WHERE f.chain_id = ${this.chainId} ${where}
      ORDER BY (b.status = 'orphaned') ASC
      LIMIT 1
    `;
    return row ? this.#fact(row) : null;
  }

  async explorerTxList(q: { cursor?: ExplorerTxCursor; blockHash?: string; limit: number }): Promise<ExplorerTxListFact[]> {
    const rows = await this.sql<ExplorerTxListRow[]>`
      SELECT t.hash, b.height, b.hash AS block_hash, t.tx_index, t.from_address, t.to_address,
             t.value_wei::text AS value_wei, t.receipt_status, b.block_time, b.status AS block_status
      FROM explorer_txs t
      JOIN blocks b ON b.chain_id = t.chain_id AND b.hash = t.block_hash
      WHERE t.chain_id = ${this.chainId}
        ${q.blockHash === undefined ? this.sql`` : this.sql`AND b.hash = ${q.blockHash.toLowerCase()}`}
        ${q.cursor === undefined ? this.sql`` : this.sql`AND (b.height, t.tx_index, t.hash) < (${q.cursor.height}, ${q.cursor.index}, ${q.cursor.hash})`}
      ORDER BY b.height DESC, t.tx_index DESC, t.hash DESC
      LIMIT ${q.limit + 1}
    `;
    return rows.map((r) => {
      if (r.receipt_status !== 'success' && r.receipt_status !== 'failed') {
        throw new Error(`indexer.tx_status_unreadable: ${r.hash}`);
      }
      return {
        hash: r.hash,
        blockHeight: Number(r.height),
        blockHash: r.block_hash,
        index: r.tx_index,
        from: r.from_address,
        to: r.to_address,
        valueWei: BigInt(r.value_wei),
        status: r.receipt_status,
        timestamp: Math.floor(new Date(r.block_time).getTime() / 1000),
        orphaned: r.block_status === 'orphaned' ? { reason: 'reorg' } : null,
      };
    });
  }

  async explorerTx(hash: string): Promise<IndexedExplorerTx | null> {
    const id = hash.toLowerCase();
    const [row] = await this.sql<ExplorerTxRow[]>`
      SELECT t.hash, t.tx_index, t.from_address, t.to_address, t.value_wei::text AS value_wei,
             t.nonce, t.gas_limit::text AS gas_limit, t.gas_price_wei::text AS gas_price_wei,
             t.gas_consumed::text AS gas_consumed, t.receipt_status, t.revert_reason, t.input_data,
             t.created_contract, b.status AS block_status
      FROM explorer_txs t
      JOIN blocks b ON b.chain_id = t.chain_id AND b.hash = t.block_hash
      WHERE t.chain_id = ${this.chainId} AND t.hash = ${id}
    `;
    if (!row) return null;
    const logs = await this.sql<ExplorerTxLogRow[]>`
      SELECT log_index, address, topics, data
      FROM explorer_tx_logs
      WHERE chain_id = ${this.chainId} AND tx_hash = ${id}
      ORDER BY log_index ASC
    `;
    let replacementHash: string | null = null;
    if (row.block_status === 'orphaned') {
      const [replacement] = await this.sql<Array<{ hash: string }>>`
        SELECT t2.hash
        FROM explorer_txs t2
        JOIN blocks b2 ON b2.chain_id = t2.chain_id AND b2.hash = t2.block_hash
        WHERE t2.chain_id = ${this.chainId}
          AND t2.from_address = ${row.from_address}
          AND t2.nonce = ${row.nonce}
          AND t2.hash <> ${id}
          AND b2.status = 'canonical'
        ORDER BY b2.height DESC
        LIMIT 1
      `;
      replacementHash = replacement?.hash ?? null;
    }
    const orphaned = row.block_status === 'orphaned';
    return {
      tx: txFromRow(row, logs),
      blockStatus: orphaned ? 'orphaned' : 'canonical',
      replacementHash,
      orphaned: orphaned ? { reason: 'reorg' } : null,
    };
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
          AND tr.tx_hash = ANY(${this.sql.array(hashes)}::text[])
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
      };
    });
  }

  async #internalCalls(hashes: readonly string[], address: string): Promise<InternalCallRow[]> {
    return this.sql<InternalCallRow[]>`
      SELECT tx_hash, path, kind, from_address, to_address, value_wei::text AS value_wei
      FROM explorer_internal_txs
      WHERE chain_id = ${this.chainId}
        AND tx_hash = ANY(${this.sql.array([...hashes])}::text[])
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

  async explorerTokensBySymbol(q: { symbol: string; limit: number }): Promise<TokenFact[]> {
    const rows = await this.sql<TokenRow[]>`
      SELECT address, symbol, name, decimals FROM explorer_tokens
      WHERE chain_id = ${this.chainId} AND lower(symbol) = lower(${q.symbol})
      ORDER BY address ASC
      LIMIT ${q.limit + 1}
    `;
    return rows.map((r) => ({ address: r.address, symbol: r.symbol, name: r.name, decimals: r.decimals }));
  }

  async explorerPools(q: { factory: string; cursor?: PoolCursor; limit: number }): Promise<PoolFact[]> {
    const rows = await this.sql<PoolRow[]>`
      ${this.poolSelect()}
      WHERE p.chain_id = ${this.chainId} AND p.factory = ${q.factory.toLowerCase()}
        ${q.cursor === undefined ? this.sql`` : this.sql`AND (b.height, t.tx_index, p.log_index) < (${q.cursor.height}, ${q.cursor.index}, ${q.cursor.logIndex})`}
      ORDER BY b.height DESC, t.tx_index DESC, p.log_index DESC
      LIMIT ${q.limit + 1}
    `;
    return rows.map(poolFact);
  }

  async explorerPool(q: { factory: string; pool: string }): Promise<PoolFact | null> {
    const rows = await this.sql<PoolRow[]>`
      ${this.poolSelect()}
      WHERE p.chain_id = ${this.chainId} AND p.factory = ${q.factory.toLowerCase()} AND p.pool = ${q.pool.toLowerCase()}
      ORDER BY b.height ASC, t.tx_index ASC, p.log_index ASC
      LIMIT 1
    `;
    return rows[0] ? poolFact(rows[0]) : null;
  }

  private poolSelect() {
    return this.sql`
      SELECT p.pool, p.factory, p.token0, p.token1, p.fee_bps, p.tx_hash, p.log_index, b.height, t.tx_index,
             t0.symbol AS symbol0, t0.name AS name0, t0.decimals AS decimals0,
             t1.symbol AS symbol1, t1.name AS name1, t1.decimals AS decimals1,
             r.reserve0::text AS reserve0, r.reserve1::text AS reserve1, r.height AS reserves_height
      FROM explorer_pools p
      JOIN explorer_txs t ON t.chain_id = p.chain_id AND t.hash = p.tx_hash
      JOIN blocks b ON b.chain_id = t.chain_id AND b.hash = t.block_hash AND b.status = 'canonical'
      LEFT JOIN explorer_tokens t0 ON t0.chain_id = p.chain_id AND t0.address = p.token0
      LEFT JOIN explorer_tokens t1 ON t1.chain_id = p.chain_id AND t1.address = p.token1
      LEFT JOIN LATERAL (
        SELECT s.reserve0, s.reserve1, s.height
        FROM explorer_syncs s
        JOIN explorer_txs st ON st.chain_id = s.chain_id AND st.hash = s.tx_hash
        JOIN blocks sb ON sb.chain_id = st.chain_id AND sb.hash = st.block_hash AND sb.status = 'canonical'
        WHERE s.chain_id = p.chain_id AND s.pool = p.pool
        ORDER BY s.height DESC, s.tx_index DESC, s.log_index DESC
        LIMIT 1
      ) r ON TRUE
    `;
  }

  async explorerPoolSwaps(q: { pool: string; cursor?: SwapCursor; limit: number }): Promise<PoolSwapFact[]> {
    const rows = await this.sql<PoolSwapRow[]>`
      SELECT s.tx_hash, s.height, s.tx_index, s.log_index, s.block_time, s.sender, s.recipient,
             s.amount0_in::text AS amount0_in, s.amount1_in::text AS amount1_in,
             s.amount0_out::text AS amount0_out, s.amount1_out::text AS amount1_out
      FROM explorer_swaps s
      JOIN explorer_txs t ON t.chain_id = s.chain_id AND t.hash = s.tx_hash
      JOIN blocks b ON b.chain_id = t.chain_id AND b.hash = t.block_hash AND b.status = 'canonical'
      WHERE s.chain_id = ${this.chainId} AND s.pool = ${q.pool.toLowerCase()}
        ${q.cursor === undefined ? this.sql`` : this.sql`AND (s.height, s.tx_index, s.log_index) < (${q.cursor.height}, ${q.cursor.index}, ${q.cursor.logIndex})`}
      ORDER BY s.height DESC, s.tx_index DESC, s.log_index DESC
      LIMIT ${q.limit + 1}
    `;
    return rows.map((r) => ({
      hash: r.tx_hash,
      blockHeight: Number(r.height),
      index: r.tx_index,
      logIndex: r.log_index,
      timestamp: Math.floor(new Date(r.block_time).getTime() / 1000),
      sender: r.sender,
      recipient: r.recipient,
      amount0In: BigInt(r.amount0_in),
      amount1In: BigInt(r.amount1_in),
      amount0Out: BigInt(r.amount0_out),
      amount1Out: BigInt(r.amount1_out),
    }));
  }

  async explorerPoolVolume(q: { pool: string; since: Date }): Promise<PoolVolumeFact> {
    const [row] = await this.sql<Array<{ volume1: string | null; swaps: string }>>`
      SELECT sum(s.amount1_in + s.amount1_out)::text AS volume1, count(*)::text AS swaps
      FROM explorer_swaps s
      JOIN explorer_txs t ON t.chain_id = s.chain_id AND t.hash = s.tx_hash
      JOIN blocks b ON b.chain_id = t.chain_id AND b.hash = t.block_hash AND b.status = 'canonical'
      WHERE s.chain_id = ${this.chainId} AND s.pool = ${q.pool.toLowerCase()} AND s.block_time >= ${q.since.toISOString()}::timestamptz
    `;
    return { volume1: BigInt(row?.volume1 ?? '0'), swaps: Number(row?.swaps ?? '0') };
  }

  async explorerPoolCandles(q: { pool: string; since: Date; seconds: number; scale: string }): Promise<CandleFact[]> {
    const pool = q.pool.toLowerCase();
    const rows = await this.sql<CandleRow[]>`
      WITH priced AS (
        SELECT s.height, s.tx_index, s.log_index,
               s.reserve1::numeric * ${q.scale}::numeric / s.reserve0 AS price,
               date_bin(make_interval(secs => ${q.seconds}), s.block_time, TIMESTAMPTZ '1970-01-01 00:00:00+00') AS bucket
        FROM explorer_syncs s
        JOIN explorer_txs t ON t.chain_id = s.chain_id AND t.hash = s.tx_hash
        JOIN blocks b ON b.chain_id = t.chain_id AND b.hash = t.block_hash AND b.status = 'canonical'
        WHERE s.chain_id = ${this.chainId} AND s.pool = ${pool} AND s.block_time >= ${q.since.toISOString()}::timestamptz AND s.reserve0 > 0
      ),
      prices AS (
        SELECT bucket,
               (array_agg(price ORDER BY height, tx_index, log_index))[1] AS open,
               max(price) AS high,
               min(price) AS low,
               (array_agg(price ORDER BY height DESC, tx_index DESC, log_index DESC))[1] AS close
        FROM priced
        GROUP BY bucket
      ),
      traded AS (
        SELECT date_bin(make_interval(secs => ${q.seconds}), s.block_time, TIMESTAMPTZ '1970-01-01 00:00:00+00') AS bucket,
               sum(s.amount1_in + s.amount1_out) AS volume1,
               count(*) AS swaps
        FROM explorer_swaps s
        JOIN explorer_txs t ON t.chain_id = s.chain_id AND t.hash = s.tx_hash
        JOIN blocks b ON b.chain_id = t.chain_id AND b.hash = t.block_hash AND b.status = 'canonical'
        WHERE s.chain_id = ${this.chainId} AND s.pool = ${pool} AND s.block_time >= ${q.since.toISOString()}::timestamptz
        GROUP BY 1
      )
      SELECT p.bucket, trim_scale(p.open)::text AS open, trim_scale(p.high)::text AS high, trim_scale(p.low)::text AS low,
             trim_scale(p.close)::text AS close, coalesce(tr.volume1, 0)::text AS volume1, coalesce(tr.swaps, 0)::text AS swaps
      FROM prices p
      LEFT JOIN traded tr ON tr.bucket = p.bucket
      ORDER BY p.bucket ASC
    `;
    return rows.map((r) => ({
      start: Math.floor(new Date(r.bucket).getTime() / 1000),
      open: r.open,
      high: r.high,
      low: r.low,
      close: r.close,
      volume1: BigInt(r.volume1),
      swaps: Number(r.swaps),
    }));
  }

  async explorerAddressInternal(q: { address: string; cursor?: ExplorerTxCursor; limit: number }): Promise<AddressInternalFact[]> {
    const address = q.address.toLowerCase();
    const rows = await this.sql<Array<{ hash: string; height: string; tx_index: number; block_time: Date }>>`
      WITH mine AS (
        SELECT DISTINCT i.tx_hash FROM explorer_internal_txs i
        WHERE i.chain_id = ${this.chainId} AND (i.from_address = ${address} OR i.to_address = ${address})
      )
      SELECT t.hash, b.height, t.tx_index, b.block_time
      FROM mine m
      JOIN explorer_txs t ON t.chain_id = ${this.chainId} AND t.hash = m.tx_hash
      JOIN blocks b ON b.chain_id = t.chain_id AND b.hash = t.block_hash AND b.status = 'canonical'
      WHERE TRUE
        ${q.cursor === undefined ? this.sql`` : this.sql`AND (b.height, t.tx_index, t.hash) < (${q.cursor.height}, ${q.cursor.index}, ${q.cursor.hash})`}
      ORDER BY b.height DESC, t.tx_index DESC, t.hash DESC
      LIMIT ${q.limit + 1}
    `;
    if (rows.length === 0) return [];
    const calls = await this.#internalCalls(
      rows.map((r) => r.hash),
      address,
    );
    const callsByHash = new Map<string, InternalCallRow[]>();
    for (const c of calls) {
      let list = callsByHash.get(c.tx_hash);
      if (!list) {
        list = [];
        callsByHash.set(c.tx_hash, list);
      }
      list.push(c);
    }
    return rows.map((r) => ({
      hash: r.hash,
      blockHeight: Number(r.height),
      index: r.tx_index,
      timestamp: Math.floor(new Date(r.block_time).getTime() / 1000),
      calls: (callsByHash.get(r.hash) ?? []).map((c) => {
        if (c.kind !== 'call' && c.kind !== 'create' && c.kind !== 'selfdestruct') {
          throw new Error(`indexer.internal_kind_unreadable: ${c.tx_hash} ${c.path}`);
        }
        return { path: c.path, kind: c.kind, from: c.from_address, to: c.to_address, valueWei: BigInt(c.value_wei) };
      }),
    }));
  }

  async explorerTraceGaps(): Promise<TraceGapsFact> {
    const [row] = await this.sql<Array<{ blocks: string; from_height: string | null; to_height: string | null; reasons: string[] | null }>>`
      SELECT COUNT(*) AS blocks, MIN(b.height) AS from_height, MAX(b.height) AS to_height,
             ARRAY_AGG(DISTINCT tr.reason) AS reasons
      FROM explorer_block_traces tr
      JOIN blocks b ON b.chain_id = tr.chain_id AND b.hash = tr.block_hash
      WHERE tr.chain_id = ${this.chainId} AND NOT tr.traced AND b.status = 'canonical'
    `;
    const blocks = Number(row?.blocks ?? 0);
    return {
      blocks,
      fromHeight: blocks > 0 && row?.from_height != null ? Number(row.from_height) : null,
      toHeight: blocks > 0 && row?.to_height != null ? Number(row.to_height) : null,
      reasons: blocks > 0 ? [...(row?.reasons ?? [])].sort() : [],
    };
  }

  async explorerAddressTokens(q: { address: string; limit: number }): Promise<TokenFact[]> {
    const address = q.address.toLowerCase();
    const rows = await this.sql<TokenRow[]>`
      SELECT DISTINCT tr.token AS address, tok.symbol, tok.name, tok.decimals
      FROM explorer_transfers tr
      JOIN explorer_txs t ON t.chain_id = tr.chain_id AND t.hash = tr.tx_hash
      JOIN blocks b ON b.chain_id = t.chain_id AND b.hash = t.block_hash AND b.status = 'canonical'
      LEFT JOIN explorer_tokens tok ON tok.chain_id = tr.chain_id AND tok.address = tr.token
      WHERE tr.chain_id = ${this.chainId} AND (tr.from_address = ${address} OR tr.to_address = ${address})
      ORDER BY tr.token ASC
      LIMIT ${q.limit + 1}
    `;
    return rows.map((r) => ({ address: r.address, symbol: r.symbol, name: r.name, decimals: r.decimals }));
  }

  async explorerBlockBefore(time: Date): Promise<BlockMarkFact | null> {
    const [row] = await this.sql<Array<{ height: string; block_time: Date }>>`
      SELECT height, block_time FROM blocks
      WHERE chain_id = ${this.chainId} AND status = 'canonical' AND block_time < ${time.toISOString()}
      ORDER BY height DESC
      LIMIT 1
    `;
    return row ? { height: Number(row.height), timestamp: Math.floor(new Date(row.block_time).getTime() / 1000) } : null;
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

  async noteExplorerTxPending(hash: string, at: Date): Promise<void> {
    const seen = at.toISOString();
    await this.sql`
      INSERT INTO explorer_tx_seen (chain_id, hash, first_seen_at)
      VALUES (${this.chainId}, ${hash.toLowerCase()}, ${seen})
      ON CONFLICT (chain_id, hash) DO NOTHING
    `;
  }

  async explorerTxPendingSince(hash: string): Promise<Date | null> {
    const [row] = await this.sql<Array<{ first_seen_at: Date | string }>>`
      SELECT first_seen_at FROM explorer_tx_seen
      WHERE chain_id = ${this.chainId} AND hash = ${hash.toLowerCase()}
    `;
    if (!row) return null;
    const at = row.first_seen_at instanceof Date ? row.first_seen_at : new Date(row.first_seen_at);
    return Number.isNaN(at.getTime()) ? null : at;
  }

  #fact(r: ExplorerFactRow): ExplorerBlockFact {
    return {
      chainId: this.chainId,
      height: Number(r.height),
      hash: r.hash,
      gasUsed: BigInt(r.gas_consumed),
      gasLimit: BigInt(r.gas_limit),
      baseFeePerGas: r.base_fee_per_gas === null ? null : BigInt(r.base_fee_per_gas),
      miner: r.miner,
      txCount: r.tx_count,
      size: r.size,
      timestamp: Math.floor(new Date(r.block_time).getTime() / 1000),
      orphaned: r.status === 'orphaned' ? { reason: 'reorg' } : null,
    };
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
    return this.#bookSnapshot(market, depth, (head) => (atHeight === undefined ? (head?.height ?? null) : atHeight));
  }

  async bookFinalized(market: string, depth: number, finalityDepth: number): Promise<BookView> {
    return this.#bookSnapshot(market, depth, (head) => finalizedHeightOf(head, finalityDepth));
  }

  async #bookSnapshot(market: string, depth: number, pick: (head: StoredBlock | null) => number | null): Promise<BookView> {
    return this.sql.begin('isolation level repeatable read read only', async (tx) => {
      const [headRow] = await tx<BlockRow[]>`
        SELECT chain_id, hash, parent_hash, height, status, block_time, event_count
        FROM blocks
        WHERE chain_id = ${this.chainId} AND status = 'canonical'
        ORDER BY height DESC
        LIMIT 1
      `;
      const head = headRow ? toStoredBlock(headRow) : null;
      const height = pick(head);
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

  async positionsOf(account: string, limit: number): Promise<readonly PositionRecord[]> {
    const rows = await this.sql<PositionRow[]>`
      SELECT DISTINCT ON (market, account) market, account, size, entry_price, block_height, block_hash
      FROM positions
      WHERE chain_id = ${this.chainId} AND lower(account) = lower(${account})
      ORDER BY market, account, block_height DESC
      LIMIT ${limit}
    `;
    return rows.map(toPosition);
  }

  async markets(limit: number): Promise<readonly string[]> {
    const rows = await this.sql<Array<{ market: string }>>`
      SELECT market FROM book_levels WHERE chain_id = ${this.chainId}
      UNION
      SELECT market FROM fills WHERE chain_id = ${this.chainId}
      UNION
      SELECT market FROM positions WHERE chain_id = ${this.chainId}
      ORDER BY market
      LIMIT ${limit}
    `;
    return rows.map((r) => r.market);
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

interface PoolRow {
  pool: string;
  factory: string;
  token0: string;
  token1: string;
  fee_bps: number;
  tx_hash: string;
  log_index: number;
  height: string;
  tx_index: number;
  symbol0: string | null;
  name0: string | null;
  decimals0: number | null;
  symbol1: string | null;
  name1: string | null;
  decimals1: number | null;
  reserve0: string | null;
  reserve1: string | null;
  reserves_height: string | null;
}

function poolFact(r: PoolRow): PoolFact {
  return {
    pool: r.pool,
    factory: r.factory,
    token0: { address: r.token0, symbol: r.symbol0, name: r.name0, decimals: r.decimals0 },
    token1: { address: r.token1, symbol: r.symbol1, name: r.name1, decimals: r.decimals1 },
    feeBps: r.fee_bps,
    createdHeight: Number(r.height),
    createdTx: r.tx_hash,
    cursor: { height: Number(r.height), index: r.tx_index, logIndex: r.log_index },
    reserves:
      r.reserve0 !== null && r.reserve1 !== null && r.reserves_height !== null
        ? { reserve0: BigInt(r.reserve0), reserve1: BigInt(r.reserve1), height: Number(r.reserves_height) }
        : null,
  };
}

interface PoolSwapRow {
  tx_hash: string;
  height: string;
  tx_index: number;
  log_index: number;
  block_time: Date;
  sender: string;
  recipient: string;
  amount0_in: string;
  amount1_in: string;
  amount0_out: string;
  amount1_out: string;
}

interface CandleRow {
  bucket: Date;
  open: string;
  high: string;
  low: string;
  close: string;
  volume1: string;
  swaps: string;
}

interface ExplorerTxRow {
  hash: string;
  tx_index: number;
  from_address: string;
  to_address: string | null;
  value_wei: string;
  nonce: number;
  gas_limit: string;
  gas_price_wei: string | null;
  gas_consumed: string | null;
  receipt_status: string;
  revert_reason: string | null;
  input_data: string;
  created_contract: string | null;
  block_status: string;
}

interface ExplorerTxListRow {
  hash: string;
  height: string;
  block_hash: string;
  tx_index: number;
  from_address: string;
  to_address: string | null;
  value_wei: string;
  receipt_status: string;
  block_time: Date;
  block_status: string;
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

interface TokenRow {
  address: string;
  symbol: string | null;
  name: string | null;
  decimals: number | null;
}

interface ExplorerTxLogRow {
  log_index: number;
  address: string;
  topics: string;
  data: string;
}

function weiColumn(value: string | null): bigint | null {
  if (value === null) return null;
  return BigInt(value);
}

function txFromRow(row: ExplorerTxRow, logs: readonly ExplorerTxLogRow[]): ChainTx {
  if (row.receipt_status !== 'success' && row.receipt_status !== 'failed') {
    throw new Error(`indexer.tx_status_unreadable: ${row.hash}`);
  }
  const parsedLogs: ChainTxLog[] = logs.map((log) => {
    const topics = JSON.parse(log.topics) as unknown;
    if (!Array.isArray(topics) || topics.some((topic) => typeof topic !== 'string')) {
      throw new Error(`indexer.tx_log_unreadable: ${row.hash}`);
    }
    return { logIndex: log.log_index, address: log.address, topics, data: log.data };
  });
  return {
    hash: row.hash,
    index: row.tx_index,
    from: row.from_address,
    to: row.to_address,
    valueWei: BigInt(row.value_wei),
    nonce: row.nonce,
    gasLimit: BigInt(row.gas_limit),
    gasPriceWei: weiColumn(row.gas_price_wei),
    gasConsumed: weiColumn(row.gas_consumed),
    status: row.receipt_status,
    revertReason: row.revert_reason,
    input: row.input_data,
    createdContract: row.created_contract,
    logs: parsedLogs,
  };
}

async function writeExplorerTxs(sql: TransactionSql, chainId: number, block: ChainBlock): Promise<void> {
  if (!block.transactions) return;
  const hashes = block.transactions.map((row) => row.hash.toLowerCase());
  await sql`
    DELETE FROM explorer_txs
    WHERE chain_id = ${chainId}
      AND (
        block_hash = ${block.hash}
        ${hashes.length > 0 ? sql`OR hash = ANY(${sql.array(hashes)}::text[])` : sql``}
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
      const created = poolCreatedOf(log);
      if (created) {
        await sql`
          INSERT INTO explorer_pools (chain_id, tx_hash, log_index, factory, pool, token0, token1, fee_bps)
          VALUES (
            ${chainId}, ${row.hash.toLowerCase()}, ${created.logIndex}, ${created.factory}, ${created.pool},
            ${created.token0}, ${created.token1}, ${created.feeBps}
          )
        `;
      }
      const swap = swapOf(log);
      if (swap) {
        await sql`
          INSERT INTO explorer_swaps (
            chain_id, tx_hash, log_index, pool, sender, recipient, amount0_in, amount1_in, amount0_out, amount1_out,
            height, tx_index, block_time
          ) VALUES (
            ${chainId}, ${row.hash.toLowerCase()}, ${swap.logIndex}, ${swap.pool}, ${swap.sender}, ${swap.recipient},
            ${swap.amount0In.toString()}, ${swap.amount1In.toString()}, ${swap.amount0Out.toString()}, ${swap.amount1Out.toString()},
            ${block.height}, ${row.index}, ${blockTimeForWrite(block.timestamp)}
          )
        `;
      }
      const synced = syncOf(log);
      if (synced) {
        await sql`
          INSERT INTO explorer_syncs (chain_id, tx_hash, log_index, pool, reserve0, reserve1, height, tx_index, block_time)
          VALUES (
            ${chainId}, ${row.hash.toLowerCase()}, ${synced.logIndex}, ${synced.pool}, ${synced.reserve0.toString()},
            ${synced.reserve1.toString()}, ${block.height}, ${row.index}, ${blockTimeForWrite(block.timestamp)}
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
