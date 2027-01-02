import { numberToHex, type Address, type Hex } from 'viem';
import { bloomOf, NO_BLOOM } from './bloom.js';
import { hashOf } from './dice.js';
import { lower, NOBODY, secondOf, type Block, type Branch, type Mined, type World } from './world.js';
import { fieldOf, hexOf, sure } from '@intafaced/feature-kit';
import { hexIn, textIn } from './asked.js';

/** What a node says when it doesn't answer. */
export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly data?: Hex,
  ) {
    super(message);
  }
}

/**
 * One server behind the address.
 *
 * - `fine`: has everything.
 * - `behind`: so many blocks or seconds late, and stays that far behind.
 * - `still`: stopped, and answers as if its last block were the newest. How far back it stopped goes by when it was made.
 * - `left`: on the branch that the network left last. As long as there is none, it is fine.
 */
export interface NodeOptions {
  readonly name: string;
  readonly kind: 'fine' | 'behind' | 'still' | 'left';
  readonly blocks?: number;
  readonly seconds?: number;
  /** How often it answers, against the others. 1 if nothing is said. */
  readonly weight?: number;
  /**
   * Asked for logs over a range that it doesn't have whole: `silent` gives what it has and says nothing. `refuses` says so, as the
   * public nodes of publicnode.com did in December 2026. `silent` if nothing is said.
   */
  readonly range?: 'silent' | 'refuses';
  /** For so many blocks it knows what contracts remembered. Older questions are refused. For ever if nothing is said. */
  readonly keepsState?: number;
  /**
   * Its words for a block it doesn't have. `reth`: "block not found", as publicnode.com answered on Base and Ethereum Sepolia in December
   * 2026. `geth`: "unknown block" and "header not found". `reth` if nothing is said.
   */
  readonly says?: 'geth' | 'reth';
  /** On a branch that was left it calls blocks of its own final. A sound node never does. */
  readonly callsOwnFinal?: boolean;
  readonly callsNewestFinal?: boolean;
  /** Transactions handed to it never reach the others. So it is with `still` and `left` if nothing is said. */
  readonly swallows?: boolean;
  /** It has the newest blocks, but the logs of the last so many are not there yet, and it doesn't say so. */
  readonly logsBehind?: number;
  /** Of this share of the blocks it never shows the logs. Always the same blocks. */
  readonly loses?: number;
  /** Whether it counts transactions that wait for a block when asked for `pending`. A `fine` one does if nothing is said. */
  readonly countsWaiting?: boolean;
  /** By their hashes it also knows blocks that were replaced, as real nodes often do. */
  readonly remembersReplaced?: boolean;
}

const GAS_PRICE = 10n ** 9n;
const EMPTY: Hex = `0x${'00'.repeat(32)}`;
interface LogFilter {
  readonly fromBlock?: string;
  readonly toBlock?: string;
  readonly blockHash?: Hex;
  readonly address?: Address | Address[];
  readonly topics?: readonly (Hex | Hex[] | null)[];
}

/** What a question for logs may hold. Whatever else it names, no node looks at. */
function filterOf(asked: unknown): LogFilter {
  const blockHash = hexIn(asked, 'blockHash');
  const [fromBlock, toBlock] = [textIn(asked, 'fromBlock'), textIn(asked, 'toBlock')];
  const [address, topics] = [fieldOf(asked, 'address'), fieldOf(asked, 'topics')];
  const oneOrMore = (value: unknown): Hex | Hex[] => (Array.isArray(value) ? value.map((v) => hexOf(String(v))) : hexOf(String(value)));
  return {
    ...(blockHash === undefined ? {} : { blockHash }),
    ...(fromBlock === undefined ? {} : { fromBlock }),
    ...(toBlock === undefined ? {} : { toBlock }),
    ...(address === undefined || address === null ? {} : { address: oneOrMore(address) }),
    ...(Array.isArray(topics) ? { topics: topics.map((t) => (t === null || t === undefined ? null : oneOrMore(t))) } : {}),
  };
}

export class PretendNode {
  private stoppedAt: { branch: Branch; top: number } | null;
  constructor(
    readonly world: World,
    readonly options: NodeOptions,
  ) {
    this.stoppedAt = options.kind === 'still' ? { branch: world.chain, top: this.back(world.chain) } : null;
  }
  /** Stands still from now on, or until `go`: at its newest block, or so many before it. */
  stop(blocks = 0): void {
    const { branch, top } = this.seen();
    this.stoppedAt ??= { branch, top: Math.max(0, top - blocks) };
  }
  go(): void {
    this.stoppedAt = null;
  }
  private back(branch: Branch): number {
    const { blocks = 0, seconds = 0 } = this.options;
    return Math.max(0, branch.top - blocks - Math.round((seconds * 1000) / this.world.speed.blockMs));
  }
  /** The branch it shows, and how far. */
  private seen(): { branch: Branch; top: number } {
    const { world, options } = this;
    if (this.stoppedAt) return this.stoppedAt;
    const branch = options.kind === 'left' ? (world.left[0] ?? world.chain) : world.chain;
    return { branch, top: options.kind === 'behind' ? this.back(branch) : branch.top };
  }
  private newest(): Block {
    const { branch, top } = this.seen();
    return sure(branch.get(top));
  }
  private final(): Block {
    const { options, world } = this;
    const { branch, top } = this.seen();
    if (options.callsNewestFinal) return sure(branch.get(top));
    const limit = sure(branch.get(top)).ms - world.speed.finalSeconds * 1000;
    let number = Math.max(0, top - Math.floor((world.speed.finalSeconds * 1000) / world.speed.blockMs));
    while (number > 0 && sure(branch.get(number)).ms > limit) number--;
    while (number < top && sure(branch.get(number + 1)).ms <= limit) number++;
    // A node on a branch that is gone never hears that one of its own blocks is final.
    if (!options.callsOwnFinal) number = Math.min(number, sharedTop(branch, world.chain));
    return sure(branch.get(number));
  }
  private byNumber(tag: unknown): Block | undefined {
    if (tag === undefined || tag === null || tag === 'latest' || tag === 'pending') return this.newest();
    if (tag === 'finalized' || tag === 'safe') return this.final();
    const { branch, top } = this.seen();
    if (tag === 'earliest') return branch.get(0);
    const number = Number(BigInt(String(tag)));
    return number > top ? undefined : branch.get(number);
  }
  private byHash(hash: Hex): Block | undefined {
    const block = this.world.block(lower(hash));
    if (block === undefined) return undefined;
    const { branch, top } = this.seen();
    if (block.number <= top && branch.has(block)) return block;
    // It was on that branch when the others were.
    const { remembersReplaced, kind } = this.options;
    return remembersReplaced && kind === 'fine' && this.world.left.some((b) => b.has(block)) ? block : undefined;
  }
  /** The block of a question about what contracts remember. Refuses when it doesn't have it, or not any more. */
  private stateAt(tag: unknown): Block {
    let block: Block | undefined;
    if (typeof tag === 'object' && tag !== null) {
      const blockHash = hexIn(tag, 'blockHash');
      block = blockHash === undefined ? this.byNumber(fieldOf(tag, 'blockNumber')) : this.byHash(blockHash);
    } else block = this.byNumber(tag);
    if (!block) {
      const hash = textIn(tag, 'blockHash');
      throw this.options.says === 'geth'
        ? new RpcError(-32000, 'header not found')
        : new RpcError(-32001, `block not found: ${hash ? `hash ${hash}` : String(tag)}`);
    }
    const { keepsState } = this.options;
    if (keepsState !== undefined && this.seen().top - block.number > keepsState)
      throw new RpcError(-32000, `missing trie node ${block.hash.slice(2)} (path ) state ${block.hash} is not available`);
    return block;
  }

  /** Answers one question, or throws an `RpcError`. */
  async answer(method: string, params: readonly unknown[]): Promise<unknown> {
    const { world } = this;
    switch (method) {
      case 'eth_chainId':
        return numberToHex(world.chainId);
      case 'net_version':
        return String(world.chainId);
      case 'web3_clientVersion':
        return `pretend/${this.options.name}`;
      case 'eth_syncing':
        return false;
      case 'eth_blockNumber':
        return numberToHex(this.newest().number);
      case 'eth_getBlockByNumber':
        return shape(this.byNumber(params[0]), params[1] === true, world.chainId);
      case 'eth_getBlockByHash':
        return shape(this.byHash(hexOf(String(params[0]))), params[1] === true, world.chainId);
      case 'eth_getLogs':
        return this.logs(filterOf(params[0]));
      case 'eth_getTransactionReceipt': {
        const found = this.find(hexOf(String(params[0])));
        return found && receiptOf(found.block, found.mined);
      }
      case 'eth_getBlockReceipts': {
        const which = String(params[0]);
        const block = which.length === 66 ? this.byHash(hexOf(which)) : this.byNumber(which);
        return block ? block.mined.map((m) => receiptOf(block, m)) : null;
      }
      case 'eth_getTransactionByHash': {
        const found = this.find(hexOf(String(params[0])));
        if (found) return transactionOf(found.block, found.mined, world.chainId);
        const tx = this.hears() ? world.pool.find((t) => t.hash === lower(hexOf(String(params[0])))) : undefined;
        return tx ? transactionOf(null, { tx, ok: true, logs: [], firstLog: 0, index: 0 }, world.chainId) : null;
      }
      case 'eth_getTransactionCount': {
        const from = lower(hexOf(String(params[0])));
        if (params[1] === 'pending' && (this.options.countsWaiting ?? this.options.kind === 'fine') && this.hears())
          return numberToHex(world.countOf(from));
        return numberToHex(this.stateAt(params[1]).state.counts.get(from) ?? 0);
      }
      case 'eth_getBalance':
        this.stateAt(params[1]);
        return numberToHex(10n ** 20n);
      case 'eth_getCode':
        return world.contractAt(hexOf(String(params[0])), this.stateAt(params[1]).number)?.code ?? '0x';
      case 'eth_getStorageAt': {
        const block = this.stateAt(params[2]);
        const contract = world.contractAt(hexOf(String(params[0])), block.number);
        return contract?.storage?.(hexOf(String(params[1])), world.stateOf(contract, block)) ?? EMPTY;
      }
      case 'eth_gasPrice':
        return numberToHex(GAS_PRICE);
      case 'eth_maxPriorityFeePerGas':
        return numberToHex(10n ** 6n);
      case 'eth_feeHistory':
        return this.fees(Number(params[0]), params[1], Array.isArray(params[2]) ? params[2] : []);
      case 'eth_call':
      case 'eth_estimateGas': {
        const what = params[0];
        const block = this.stateAt(params[1]);
        const tx = {
          from: hexIn(what, 'from') ?? NOBODY,
          to: hexIn(what, 'to') ?? null,
          data: hexIn(what, 'data') ?? hexIn(what, 'input') ?? hexOf('0x'),
          value: BigInt(textIn(what, 'value') ?? 0),
        };
        const done = await world.run(block.state, { tx, number: block.number, time: BigInt(secondOf(block)), branch: this.seen().branch });
        if (done.refused) {
          const { reason, data } = done.refused;
          throw new RpcError(3, reason === null ? 'execution reverted' : `execution reverted: ${reason}`, data);
        }
        return method === 'eth_call' ? done.answer : numberToHex(done.logs.length === 0 ? 21_000 : 60_000 + 20_000 * done.logs.length);
      }
      case 'eth_sendRawTransaction':
        try {
          return await world.sendRaw(hexOf(String(params[0])), this.hears());
        } catch (err) {
          throw new RpcError(-32000, err instanceof Error ? err.message : String(err));
        }
      default:
        throw new RpcError(-32601, `the method ${method} does not exist/is not available`);
    }
  }

  /** Whether it is in touch with the others. */
  private hears(): boolean {
    const { kind, swallows } = this.options;
    return !(swallows ?? (this.stoppedAt !== null || (kind === 'left' && this.world.left.length > 0)));
  }
  private find(hash: Hex): { block: Block; mined: Mined } | null {
    const { branch, top } = this.seen();
    const block = this.world.blocksWith(lower(hash)).findLast((b) => b.number <= top && branch.has(b));
    return block ? { block, mined: sure(block.mined.find((m) => m.tx.hash === lower(hash))) } : null;
  }

  private logs(filter: LogFilter): unknown[] {
    const { branch, top } = this.seen();
    const fits = matcher(filter);
    if (filter.blockHash !== undefined) {
      const block = this.byHash(filter.blockHash);
      if (!block)
        throw this.options.says === 'geth'
          ? new RpcError(-32000, 'unknown block')
          : new RpcError(-32001, `block not found: hash ${filter.blockHash}`);
      return this.logsIn(block).filter(fits);
    }
    const number = (tag: string | undefined): number => (tag?.startsWith('0x') ? Number(BigInt(tag)) : sure(this.byNumber(tag)).number);
    const [from, to] = [number(filter.fromBlock), number(filter.toBlock)];
    if (to > top && this.options.range === 'refuses')
      throw new RpcError(-32602, `block range extends beyond current head block: requested ${to}, head ${top}`);
    const found: unknown[] = [];
    for (let n = Math.max(0, from); n <= Math.min(to, top); n++) {
      const block = sure(branch.get(n));
      if (block.mined.length > 0) found.push(...this.logsIn(block).filter(fits));
    }
    return found;
  }

  private logsIn(block: Block) {
    const { logsBehind = 0, loses = 0, name } = this.options;
    if (block.number > this.seen().top - logsBehind) return [];
    if (loses > 0 && hashOf(`${name} loses ${block.hash}`) / 2 ** 32 < loses) return [];
    return logsOf(block);
  }

  private fees(wanted: number, upTo: unknown, rewards: readonly number[]) {
    const newest = this.byNumber(upTo) ?? this.newest();
    const count = Math.min(wanted, newest.number + 1);
    return {
      oldestBlock: numberToHex(newest.number - count + 1),
      baseFeePerGas: Array.from({ length: count + 1 }, () => numberToHex(GAS_PRICE / 2n)),
      gasUsedRatio: Array.from({ length: count }, () => 0.5),
      reward: Array.from({ length: count }, () => rewards.map(() => numberToHex(10n ** 6n))),
    };
  }
}

/** The last number up to which two branches have the same blocks. */
export function sharedTop(a: Branch, b: Branch): number {
  let low = 0;
  let high = Math.min(a.top, b.top);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (a.get(middle) === b.get(middle)) low = middle;
    else high = middle - 1;
  }
  return low;
}

function matcher(filter: LogFilter): (log: { address: Address; topics: readonly Hex[] }) => boolean {
  const addresses = filter.address === undefined ? null : new Set([filter.address].flat().map(lower));
  const topics = (filter.topics ?? []).map((t) =>
    t === null || (Array.isArray(t) && t.length === 0) ? null : new Set([t].flat().map(lower)),
  );
  return (log) =>
    (addresses === null || addresses.has(log.address)) &&
    topics.every((want, i) => want === null || (log.topics[i] !== undefined && want.has(log.topics[i])));
}
const logsOf = (block: Block) => block.mined.flatMap((m) => shapeLogs(block, m));
const shapeLogs = (block: Block, m: Mined) =>
  m.logs.map((l, i) => ({
    address: l.address,
    topics: l.topics,
    data: l.data,
    blockNumber: numberToHex(block.number),
    blockHash: block.hash,
    blockTimestamp: numberToHex(secondOf(block)),
    transactionHash: m.tx.hash,
    transactionIndex: numberToHex(m.index),
    logIndex: numberToHex(m.firstLog + i),
    removed: false,
  }));
function shape(block: Block | undefined, whole: boolean, chainId: number) {
  if (block === undefined) return null;
  return {
    number: numberToHex(block.number),
    hash: block.hash,
    parentHash: block.parent,
    timestamp: numberToHex(secondOf(block)),
    logsBloom: block.bloom,
    transactions: block.mined.map((m) => (whole ? transactionOf(block, m, chainId) : m.tx.hash)),
    baseFeePerGas: numberToHex(GAS_PRICE / 2n),
    gasLimit: '0x1c9c380',
    gasUsed: numberToHex(100_000 * block.mined.length),
    difficulty: '0x0',
    size: '0x400',
    nonce: '0x0000000000000000',
    miner: NOBODY,
    extraData: '0x',
    mixHash: EMPTY,
    sha3Uncles: EMPTY,
    stateRoot: EMPTY,
    transactionsRoot: EMPTY,
    receiptsRoot: EMPTY,
    uncles: [],
  };
}
const receiptOf = (block: Block, m: Mined) => ({
  transactionHash: m.tx.hash,
  transactionIndex: numberToHex(m.index),
  blockNumber: numberToHex(block.number),
  blockHash: block.hash,
  status: m.ok ? '0x1' : '0x0',
  from: m.tx.from,
  to: m.tx.to,
  type: '0x2',
  gasUsed: '0x186a0',
  cumulativeGasUsed: numberToHex(100_000 * (m.index + 1)),
  effectiveGasPrice: numberToHex(GAS_PRICE),
  contractAddress: null,
  logsBloom: m.logs.length === 0 ? NO_BLOOM : bloomOf(m.logs),
  logs: shapeLogs(block, m),
});
const transactionOf = (block: Block | null, m: Mined, chainId: number) => ({
  hash: m.tx.hash,
  from: m.tx.from,
  to: m.tx.to,
  nonce: numberToHex(m.tx.nonce),
  input: m.tx.data,
  value: numberToHex(m.tx.value),
  gas: numberToHex(m.tx.gas),
  gasPrice: numberToHex(m.tx.fee),
  maxFeePerGas: numberToHex(m.tx.fee),
  maxPriorityFeePerGas: numberToHex(m.tx.tip),
  chainId: numberToHex(chainId),
  type: '0x2',
  accessList: [],
  v: '0x0',
  r: EMPTY,
  s: EMPTY,
  blockNumber: block && numberToHex(block.number),
  blockHash: block && block.hash,
  transactionIndex: block && numberToHex(m.index),
});
