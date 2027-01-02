import type { ChainTxLog } from '../chain/source.js';

export const ERC20_TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

export interface ExplorerTxCursor {
  readonly height: number;
  readonly index: number;
  readonly hash: string;
}

export interface TransferFact {
  readonly logIndex: number;
  readonly token: string;
  readonly from: string;
  readonly to: string;
  readonly amount: bigint;
}

const TOPIC_ADDRESS = /^0x0{24}([0-9a-f]{40})$/;

export function transferOf(log: ChainTxLog): TransferFact | null {
  const topics = log.topics.map((topic) => topic.toLowerCase());
  if (topics.length !== 3 || topics[0] !== ERC20_TRANSFER_TOPIC) return null;
  const from = TOPIC_ADDRESS.exec(topics[1] ?? '');
  const to = TOPIC_ADDRESS.exec(topics[2] ?? '');
  if (!from || !to || !/^0x[0-9a-fA-F]{64}$/.test(log.data)) return null;
  return {
    logIndex: log.logIndex,
    token: log.address.toLowerCase(),
    from: `0x${from[1]}`,
    to: `0x${to[1]}`,
    amount: BigInt(log.data),
  };
}

export interface TokenFact {
  readonly address: string;
  readonly symbol: string | null;
  readonly name: string | null;
  readonly decimals: number | null;
}

export interface AddressTransferFact {
  readonly token: TokenFact;
  readonly from: string;
  readonly to: string;
  readonly amount: bigint;
}

export interface NativeMoveFact {
  readonly from: string;
  readonly to: string;
  readonly amount: bigint;
}

export interface AddressTxFact {
  readonly hash: string;
  readonly blockHeight: number;
  readonly blockHash: string;
  readonly index: number;
  readonly timestamp: number;
  readonly from: string;
  readonly to: string | null;
  readonly status: 'success' | 'failed';
  readonly revertReason: string | null;
  readonly transfers: readonly AddressTransferFact[];
  readonly native: readonly NativeMoveFact[];
  /** What `from` paid the network for it, all of it. Null: not known. */
  readonly feeWei: bigint | null;
  readonly checkFee?: { readonly value: bigint };
}

export type ExplorerAddressTxs = (q: { address: string; cursor?: ExplorerTxCursor; limit: number }) => Promise<AddressTxFact[]>;

export interface ExplorerAddressSource {
  readonly txs: ExplorerAddressTxs;
  readonly traced: () => Promise<boolean>;
}

export type TransferDirection = 'in' | 'out' | 'self';

export function directionOf(transfer: { from: string; to: string }, address: string): TransferDirection {
  const self = address.toLowerCase();
  const from = transfer.from.toLowerCase() === self;
  const to = transfer.to.toLowerCase() === self;
  if (from && to) return 'self';
  return from ? 'out' : 'in';
}

export async function listAddressTxPage(
  list: ExplorerAddressTxs,
  q: { address: string; cursor?: ExplorerTxCursor; limit: number },
): Promise<{ rows: AddressTxFact[]; nextCursor: ExplorerTxCursor | null }> {
  const fetched = await list(q);
  const rows = fetched.slice(0, q.limit);
  const last = rows[rows.length - 1];
  const nextCursor = fetched.length > q.limit && last ? { height: last.blockHeight, index: last.index, hash: last.hash } : null;
  return { rows, nextCursor };
}

export const TRACE_NOT_RECORDED = 'indexer.trace_not_recorded';

export interface AddressStateSource {
  readonly account: (address: string, height: number) => Promise<{ balanceWei: bigint; isContract: boolean }>;
}

export interface AddressPageSource {
  readonly state: AddressStateSource;
}
