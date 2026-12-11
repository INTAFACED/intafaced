import { parseAmount, type Amount } from '@intafaced/ledger-client/money';

export type BookSide = 'bid' | 'ask';
export type TakerSide = 'buy' | 'sell';

export type BlockHash = string;

export interface ChainHead {
  readonly height: number;
  readonly hash: BlockHash;
}

interface EventBase {
  readonly logIndex: number;
}

export interface BookLevelEvent extends EventBase {
  readonly kind: 'book_level';
  readonly market: string;
  readonly side: BookSide;
  readonly price: string;
  readonly quantity: string;
}

export interface FillEvent extends EventBase {
  readonly kind: 'fill';
  readonly market: string;
  readonly price: string;
  readonly quantity: string;
  readonly takerSide: TakerSide;
  readonly maker: string;
  readonly taker: string;
}

export interface PositionEvent extends EventBase {
  readonly kind: 'position';
  readonly market: string;
  readonly account: string;
  readonly size: string;
  readonly entryPrice: string;
}

export type ChainEvent = BookLevelEvent | FillEvent | PositionEvent;

export interface ChainBlock {
  readonly chainId: number;
  readonly height: number;
  readonly hash: BlockHash;
  readonly parentHash: BlockHash;
  readonly timestamp: number;
  readonly events: readonly ChainEvent[];
  readonly header?: ChainBlockHeader;
  readonly transactions?: readonly ChainTx[];
  readonly tokens?: readonly ChainToken[];
  readonly internal?: ChainBlockInternal;
}

export type ChainBlockInternal =
  { readonly read: true; readonly calls: readonly ChainInternalCall[] } | { readonly read: false; readonly reason: string };

export interface ChainInternalCall {
  readonly txHash: string;
  readonly path: string;
  readonly kind: 'call' | 'create' | 'selfdestruct';
  readonly from: string;
  readonly to: string;
  readonly valueWei: bigint;
}

export interface ChainToken {
  readonly address: string;
  readonly symbol: string | null;
  readonly name: string | null;
  readonly decimals: number | null;
}

export interface ChainBlockHeader {
  readonly gasUsed: bigint;
  readonly gasLimit: bigint;
  /** External: null when the network does not report it (pre-EIP-1559) — never zero. */
  readonly baseFeePerGas: bigint | null;
  readonly miner: string;
  readonly txCount: number;
  readonly size: number;
}

export interface ChainTxLog {
  readonly logIndex: number;
  readonly address: string;
  readonly topics: readonly string[];
  readonly data: string;
}

export interface ChainTx {
  readonly hash: string;
  readonly index: number;
  readonly from: string;
  readonly to: string | null;
  readonly valueWei: bigint;
  readonly nonce: number;
  readonly gasLimit: bigint;
  readonly gasPriceWei: bigint | null;
  readonly gasConsumed: bigint | null;
  readonly status: 'success' | 'failed';
  readonly revertReason: string | null;
  readonly input: string;
  readonly createdContract: string | null;
  readonly logs: readonly ChainTxLog[];
}

export interface ChainSource {
  readonly chainId: number;

  head(): Promise<ChainHead | null>;

  blockAt(height: number): Promise<ChainBlock | null>;
}

export class ChainDataError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = 'ChainDataError';
  }
}

const HASH_RE = /^0x[0-9a-f]{64}$/;
const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

function assertBlockHash(value: string, what: string): BlockHash {
  if (!HASH_RE.test(value)) {
    throw new ChainDataError(`${what} must be 0x + 64 lowercase hex, got "${value}"`, 'indexer.bad_hash');
  }
  return value;
}

function assertAddress(value: string, what: string): string {
  if (!ADDRESS_RE.test(value)) {
    throw new ChainDataError(`${what} must be a 20-byte hex address, got "${value}"`, 'indexer.bad_address');
  }
  return value;
}

export function amountOf(value: string, what: string): Amount {
  try {
    return parseAmount(value);
  } catch (err) {
    throw new ChainDataError(`${what}: ${(err as Error).message}`, 'indexer.bad_amount');
  }
}

export function positiveAmountOf(value: string, what: string): Amount {
  const parsed = amountOf(value, what);
  if (parsed <= 0n) throw new ChainDataError(`${what} must be positive, got "${value}"`, 'indexer.bad_amount');
  return parsed;
}

export function nonNegativeAmountOf(value: string, what: string): Amount {
  const parsed = amountOf(value, what);
  if (parsed < 0n) throw new ChainDataError(`${what} must not be negative, got "${value}"`, 'indexer.bad_amount');
  return parsed;
}

/**
 * Structural checks a block must pass before any of it is projected.
 *
 * All-or-nothing on purpose: a block is applied in one transaction, so a block
 * with one bad event must be rejected whole rather than half-projected. Half a
 * block is the state no amount of later reorg handling can reason about,
 * because nothing records that it was ever half-applied.
 */
export function assertValidBlock(block: ChainBlock): void {
  assertBlockHash(block.hash, 'block hash');
  assertBlockHash(block.parentHash, 'parent hash');

  if (!Number.isSafeInteger(block.height) || block.height < 0) {
    throw new ChainDataError(`block height must be a non-negative integer, got ${block.height}`, 'indexer.bad_height');
  }
  if (block.hash === block.parentHash) {
    throw new ChainDataError(`block ${block.height} is its own parent`, 'indexer.bad_parent');
  }

  const seen = new Set<number>();
  for (const event of block.events) {
    if (!Number.isSafeInteger(event.logIndex) || event.logIndex < 0) {
      throw new ChainDataError(`log index must be a non-negative integer, got ${event.logIndex}`, 'indexer.bad_log_index');
    }
    if (seen.has(event.logIndex)) {
      throw new ChainDataError(`duplicate logIndex ${event.logIndex} in block ${block.height}`, 'indexer.duplicate_log_index');
    }
    seen.add(event.logIndex);

    switch (event.kind) {
      case 'book_level':
        positiveAmountOf(event.price, 'book level price');
        nonNegativeAmountOf(event.quantity, 'book level quantity');
        break;
      case 'fill':
        positiveAmountOf(event.price, 'fill price');
        positiveAmountOf(event.quantity, 'fill quantity');
        assertAddress(event.maker, 'fill maker');
        assertAddress(event.taker, 'fill taker');
        break;
      case 'position':
        amountOf(event.size, 'position size');
        nonNegativeAmountOf(event.entryPrice, 'position entry price');
        assertAddress(event.account, 'position account');
        break;
    }
  }

  if (block.transactions) assertChainTxs(block.transactions, block.height);
  if (block.internal) assertInternal(block.internal, block.transactions ?? [], block.height);
}

const PATH_RE = /^(?:0|[1-9]\d{0,5})(?:\.(?:0|[1-9]\d{0,5}))*$/;

function assertInternal(internal: ChainBlockInternal, transactions: readonly ChainTx[], height: number): void {
  if (!internal.read) {
    if (typeof internal.reason !== 'string' || !/^indexer\.[a-z_]+$/.test(internal.reason)) {
      throw new ChainDataError(`block ${height} trace refusal must carry a code`, 'indexer.bad_trace');
    }
    return;
  }
  const hashes = new Set(transactions.map((tx) => tx.hash));
  const keys = new Set<string>();
  for (const call of internal.calls) {
    if (!hashes.has(call.txHash))
      throw new ChainDataError(`internal call names tx ${call.txHash} not in block ${height}`, 'indexer.bad_trace');
    if (!PATH_RE.test(call.path)) throw new ChainDataError(`internal call path "${call.path}" is not a trace path`, 'indexer.bad_trace');
    const key = `${call.txHash}:${call.path}`;
    if (keys.has(key)) throw new ChainDataError(`duplicate internal call ${key} in block ${height}`, 'indexer.bad_trace');
    keys.add(key);
    if (call.kind !== 'call' && call.kind !== 'create' && call.kind !== 'selfdestruct') {
      throw new ChainDataError(`internal call kind ${String(call.kind)}`, 'indexer.bad_trace');
    }
    assertAddress(call.from, 'internal call from');
    assertAddress(call.to, 'internal call to');
    assertNonNegativeWei(call.valueWei, 'internal call value');
  }
}

const HEX_DATA = /^0x(?:[0-9a-fA-F]{2})*$/;
const TOPIC_RE = /^0x[0-9a-fA-F]{64}$/;

function assertNonNegativeWei(value: bigint, what: string): void {
  if (typeof value !== 'bigint' || value < 0n) {
    throw new ChainDataError(`${what} must be a non-negative wei bigint`, 'indexer.bad_amount');
  }
}

function assertChainTxs(transactions: readonly ChainTx[], height: number): void {
  const hashes = new Set<string>();
  const indexes = new Set<number>();
  for (const tx of transactions) {
    assertBlockHash(tx.hash, 'tx hash');
    if (hashes.has(tx.hash)) throw new ChainDataError(`duplicate tx hash ${tx.hash} in block ${height}`, 'indexer.duplicate_tx');
    hashes.add(tx.hash);
    if (!Number.isSafeInteger(tx.index) || tx.index < 0) {
      throw new ChainDataError(`tx index must be a non-negative integer, got ${tx.index}`, 'indexer.bad_tx_index');
    }
    if (indexes.has(tx.index)) throw new ChainDataError(`duplicate tx index ${tx.index} in block ${height}`, 'indexer.duplicate_tx');
    indexes.add(tx.index);
    assertAddress(tx.from, 'tx from');
    if (tx.to !== null) assertAddress(tx.to, 'tx to');
    assertNonNegativeWei(tx.valueWei, 'tx value');
    if (!Number.isSafeInteger(tx.nonce) || tx.nonce < 0) {
      throw new ChainDataError(`tx nonce must be a non-negative integer, got ${tx.nonce}`, 'indexer.bad_nonce');
    }
    assertNonNegativeWei(tx.gasLimit, 'tx gas limit');
    if (tx.gasPriceWei !== null) assertNonNegativeWei(tx.gasPriceWei, 'tx gas price');
    if (tx.gasConsumed !== null) assertNonNegativeWei(tx.gasConsumed, 'tx gas consumed');
    if (tx.status !== 'success' && tx.status !== 'failed') {
      throw new ChainDataError(`tx status must be success or failed, got ${tx.status}`, 'indexer.bad_tx_status');
    }
    if (tx.status === 'success' && tx.revertReason !== null) {
      throw new ChainDataError(`successful tx ${tx.hash} cannot carry a revert reason`, 'indexer.bad_tx_status');
    }
    if (!HEX_DATA.test(tx.input)) throw new ChainDataError(`tx input is not hex`, 'indexer.bad_tx_input');
    if (tx.createdContract !== null) assertAddress(tx.createdContract, 'created contract');
    const logIndexes = new Set<number>();
    for (const log of tx.logs) {
      if (!Number.isSafeInteger(log.logIndex) || log.logIndex < 0) {
        throw new ChainDataError(`tx log index must be a non-negative integer`, 'indexer.bad_log_index');
      }
      if (logIndexes.has(log.logIndex)) {
        throw new ChainDataError(`duplicate logIndex ${log.logIndex} on tx ${tx.hash}`, 'indexer.duplicate_log_index');
      }
      logIndexes.add(log.logIndex);
      assertAddress(log.address, 'tx log address');
      for (const topic of log.topics) {
        if (!TOPIC_RE.test(topic)) throw new ChainDataError(`tx log topic is not 32 bytes`, 'indexer.bad_log_topic');
      }
      if (!HEX_DATA.test(log.data)) throw new ChainDataError(`tx log data is not hex`, 'indexer.bad_log_data');
    }
  }
}
