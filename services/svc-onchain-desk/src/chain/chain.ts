import { fieldOf, messageOf } from '@intafaced/feature-kit';
import { NETWORK } from '@intafaced/onchain-desk-contract';
import {
  BaseError,
  ContractFunctionZeroDataError,
  BlockNotFoundError,
  bytesToHex,
  createPublicClient,
  decodeErrorResult,
  decodeEventLog,
  decodeFunctionResult,
  encodeFunctionData,
  hexToBytes,
  http,
  isHex,
  keccak256,
  maxUint256,
  maxUint64,
  toEventSelector,
  type Abi,
  type Address,
  type Hex,
  type HttpTransport,
  type PublicClient,
  type RpcLog,
} from 'viem';
import type { RepeatOrder } from '../app.js';
import { ACCOUNTS_ABI, COMPOSABLE_ABI, FEED_ABI, POLLER_ABI, REPEAT_ABI, SETTLEMENT_ABI, TOKEN_ABI } from '../cow/abi.js';
import type { PlanParams } from '../cow/plan.js';
import { chainUnavailable } from '../errors.js';
import { must } from '../must.js';
import { CHAIN, COW, TOKENS, type Token } from './network.js';
import { fromAny } from './way.js';

export interface Block {
  readonly number: bigint;
  readonly hash: Hex;
  readonly time: bigint;
}
export interface Header extends Block {
  /** The hash of the block before it. */
  readonly parent: Hex;
  /** Whether one of CoW's contracts may have reported something in it. The block says so itself, and never leaves one out. */
  readonly mayHold: boolean;
}

/**
 * What CoW's settlement contract knows about an order. `cancelled`: its owner made it impossible, so it can never trade again. Whether it
 * had traded before that the contract no longer knows; only the trade itself tells.
 */
export type Filled = { readonly at: 'nothing' } | { readonly at: 'traded'; readonly units: bigint } | { readonly at: 'cancelled' };
/** The contract writes both into one number: the largest there is means that the owner made the order impossible. */
export const readFilled = (amount: bigint): Filled =>
  amount === 0n ? { at: 'nothing' } : amount === maxUint256 ? { at: 'cancelled' } : { at: 'traded', units: amount };

/** What the chain says happened. */
type What =
  | { readonly kind: 'created'; readonly account: Address; readonly params: PlanParams }
  | {
      readonly kind: 'registered';
      readonly schedule: Hex;
      readonly account: Address;
      readonly wallet: Address;
      readonly epoch: bigint;
      readonly plan: Hex;
    }
  | { readonly kind: 'revoked'; readonly schedule: Hex }
  | { readonly kind: 'pulled'; readonly schedule: Hex; readonly digest: Hex; readonly units: bigint; readonly time: bigint }
  | {
      readonly kind: 'trade';
      readonly owner: Address;
      readonly sellToken: Address;
      readonly buyToken: Address;
      readonly sold: bigint;
      readonly bought: bigint;
      readonly uid: Hex;
      readonly time: bigint;
    }
  | { readonly kind: 'invalidated'; readonly uid: Hex; readonly time: bigint };
export type ChainEvent = What & { readonly block: bigint; readonly logIndex: number; readonly tx: Hex };

export interface CowOrderOnChain {
  readonly sellToken: Address;
  readonly buyToken: Address;
  readonly receiver: Address;
  readonly sellAmount: bigint;
  readonly buyAmount: bigint;
  readonly validTo: number;
  readonly appData: Hex;
  readonly feeAmount: bigint;
  readonly kind: Hex;
  readonly partiallyFillable: boolean;
  readonly sellTokenBalance: Hex;
  readonly buyTokenBalance: Hex;
}

/** A price of Chainlink's, and the second at which it was made. */
export interface Price {
  readonly answer: bigint;
  readonly at: bigint;
}

/** What a repeated or stop order says when it is asked for a trade. */
export type Asked =
  | { readonly at: 'order'; readonly order: CowOrderOnChain; readonly signature: Hex }
  | { readonly at: 'later'; readonly time: number; readonly reason: string }
  | { readonly at: 'soon'; readonly reason: string }
  /** It refused for a reason that may pass, such as a price that makes no sense. Not knowing is not the end. */
  | { readonly at: 'unsure'; readonly reason: string }
  | { readonly at: 'over'; readonly reason: string };

const EVENTS = [...COMPOSABLE_ABI, ...POLLER_ABI, ...SETTLEMENT_ABI].filter((x) => x.type === 'event');
const topicsOf = (abi: Abi): Hex[] => abi.flatMap((x) => (x.type === 'event' ? [toEventSelector(x)] : []));
/** Each contract with what it reports. */
const REPORTS = [
  { source: COW.composable.address, topics: topicsOf(COMPOSABLE_ABI) },
  { source: COW.poller.address, topics: topicsOf(POLLER_ABI) },
  { source: COW.settlement.address, topics: topicsOf(SETTLEMENT_ABI) },
];
const SOURCES: Address[] = REPORTS.map((r) => r.source);
const TOPICS = REPORTS.flatMap((r) => r.topics);
export function lower(text: Hex): Hex;
export function lower(text: string): string;
export function lower(text: string): string {
  return text.toLowerCase();
}
/** A block by its number, or by its hash: then a node on another branch cannot answer for its own. */
const from = (block: bigint | Hex | undefined) =>
  block === undefined ? {} : typeof block === 'bigint' ? { blockNumber: block } : { blockHash: block };
/** A contract we did not write answers within this, or not at all. */
const READ_GAS = 5_000_000n;
const BATCH = 50;

/** The three bits that stand for a value in such a summary: which byte, and which bit of it. */
function bitsOf(value: Hex): (readonly [at: number, mask: number])[] {
  const hash = hexToBytes(keccak256(value));
  return [0, 2, 4].map((i) => {
    const bit = ((must(hash[i], 'a byte') << 8) | must(hash[i + 1], 'a byte')) & 2047;
    return [255 - (bit >> 3), 1 << (bit & 7)] as const;
  });
}
/** A block's own summary of who reported what in it (a Bloom filter of 2048 bits). It can say "maybe" for nothing, never "no" for something. */
export function maybeIn(bloom: Hex, value: Hex): boolean {
  const bits = hexToBytes(bloom);
  return bitsOf(value).every(([at, mask]) => (must(bits[at], 'a byte') & mask) !== 0);
}
/** The summary of a block with these reports in it, as the network works it out: three bits for who reported and for each topic. */
export function bloomOf(logs: readonly { readonly address: Hex; readonly topics: readonly Hex[] }[]): Hex {
  const bits = new Uint8Array(256);
  for (const value of new Set(logs.flatMap(({ address, topics }) => [lower(address), ...topics.map((t) => lower(t))])))
    for (const [at, mask] of bitsOf(value)) bits[at] = must(bits[at], 'a byte') | mask;
  return bytesToHex(bits);
}
const headerOf = (block: { number: bigint; hash: Hex; timestamp: bigint; parentHash: Hex; logsBloom: Hex | null }): Header => {
  const { logsBloom: bloom } = block;
  return {
    number: block.number,
    hash: block.hash,
    time: block.timestamp,
    parent: block.parentHash,
    mayHold: bloom === null || REPORTS.some(({ source, topics }) => maybeIn(bloom, source) && topics.some((t) => maybeIn(bloom, t))),
  };
};
const FEED_DECIMALS = 8;
const MOST_ACCOUNTS = 10_000;
/**
 * Whether our contracts go by this price at `now`, the time of a block: the rule of `_priceNow` in StopOrder.sol and RepeatOrder.sol, word for word. Whoever
 * says that a price is good uses this one, or a stop would be called fit while the contract sells nothing.
 */
export const counts = ({ answer, at }: Price, now: bigint, maxAge: number): boolean =>
  at <= now && now - at <= BigInt(maxAge) && isPrice(answer);
const isPrice = (answer: bigint): boolean => answer > 0n && answer <= maxUint64;

function readEvent(data: Hex, [first, ...more]: readonly Hex[]): What | null {
  if (first === undefined) return null;
  let log;
  try {
    log = decodeEventLog({ abi: EVENTS, data, topics: [first, ...more] });
  } catch {
    return null;
  }
  switch (log.eventName) {
    case 'ConditionalOrderCreated': {
      const { handler, salt, staticInput } = log.args.params;
      return {
        kind: 'created',
        account: lower(log.args.owner),
        params: { handler: lower(handler), salt: lower(salt), staticInput: lower(staticInput) },
      };
    }
    case 'ScheduleRegistered':
      return {
        kind: 'registered',
        schedule: log.args.id,
        account: lower(log.args.owner),
        wallet: lower(log.args.funder),
        epoch: log.args.authEpoch,
        plan: log.args.paramsHash,
      };
    case 'ScheduleRevoked':
      return { kind: 'revoked', schedule: log.args.id };
    case 'Pulled':
      return { kind: 'pulled', schedule: log.args.id, digest: log.args.orderDigest, units: log.args.amount, time: 0n };
    case 'Trade':
      return {
        kind: 'trade',
        owner: lower(log.args.owner),
        sellToken: lower(log.args.sellToken),
        buyToken: lower(log.args.buyToken),
        sold: log.args.sellAmount,
        bought: log.args.buyAmount,
        uid: lower(log.args.orderUid),
        time: 0n,
      };
    case 'OrderInvalidated':
      return { kind: 'invalidated', uid: lower(log.args.orderUid), time: 0n };
  }
}

/** What one report of a block says, if it is one of ours. */
function reportIn(block: Pick<Header, 'number' | 'hash' | 'time'>, log: RpcLog): ChainEvent[] {
  if (log.blockHash !== block.hash || log.logIndex === null || log.transactionHash === null) return [];
  const event = readEvent(log.data, log.topics);
  if (event === null) return [];
  const at = { block: block.number, logIndex: Number(log.logIndex), tx: log.transactionHash };
  // When it was fetched tells which part it was for, and when it was ruled out whether it had run out by then.
  return ['time' in event ? { ...event, ...at, time: block.time } : { ...event, ...at }];
}

/** What a contract gave as its reason, or null when it was not the contract that said no. */
function refusalIn(err: unknown) {
  const found = err instanceof BaseError ? err.walk((e) => isHex(fieldOf(e, 'data'))) : null;
  const data = fieldOf(found, 'data');
  try {
    return isHex(data) ? decodeErrorResult({ abi: COMPOSABLE_ABI, data }) : null;
  } catch {
    return null;
  }
}

/** A contract said no. Anything else means that nobody was asked. */
const reverted = (err: unknown): boolean => err instanceof BaseError && err.walk((e) => /revert/i.test(messageOf(e))) !== null;

/** A contract that says no, or doesn't know the question, has nothing to say. Anything else means that nobody was asked. */
const silence = (err: unknown): null => {
  if (reverted(err) || (err instanceof BaseError && err.walk((e) => e instanceof ContractFunctionZeroDataError) !== null)) return null;
  throw err;
};

/** From when to when there was no price for our contracts to go by. */
export interface Gap {
  readonly from: bigint;
  readonly to: bigint;
}
const DAY = 86_400n;
/** So many rounds of a feed are asked for at once, and so often: far more than a feed has in a day on which its price runs. */
const ROUNDS = 24;
const PAGES = 30;
/** What is older than this is in a final block, and a round never changes after that. */
const ROUND_FINAL = 3_600n;
/** Above it, the number of a round says which of its contracts the feed asked then. Each of them counts from one. */
const PHASE = 1n << 64n;
/**
 * All the times between these rounds of a feed, the newest first, at which our contracts had no price to go by, and that ended less than a day ago. A round
 * holds until the next one comes, but only as long as it may be old, and not at all when it says no price that they take.
 */
export function gapsIn(rounds: readonly Price[], maxAge: bigint, now: bigint): readonly Gap[] {
  const gaps: Gap[] = [];
  const old = [...rounds].reverse();
  for (const [i, { answer, at }] of old.entries()) {
    const to = old[i + 1]?.at;
    if (to === undefined) break;
    const from = isPrice(answer) ? at + maxAge : at,
      last = gaps.at(-1);
    if (from >= to) continue;
    if (last?.to === from) gaps[gaps.length - 1] = { from: last.from, to };
    else gaps.push({ from, to });
  }
  return gaps.filter(({ to }) => now - to <= DAY);
}

const least = (a: bigint, b: bigint): bigint => (a < b ? a : b);

/** The newest block is so old that the node, or the whole network, must have stopped. */
const OLDEST_HEAD = 300;
export const behind = (head: Block): boolean => Date.now() / 1000 - Number(head.time) > OLDEST_HEAD;

type Client = PublicClient<HttpTransport, typeof CHAIN>;
const clientOf = (rpcUrl: string, batch: false | { batchSize: number }): Client =>
  createPublicClient({ chain: CHAIN, transport: http(rpcUrl, { timeout: 15_000, retryCount: 2, batch }) });

export class Chain {
  readonly client: Client;
  /** The same address, for many small questions at once. */
  private readonly many: Client;
  private readonly accounts = new Map<Address, Address>();

  constructor(
    rpcUrl: string,
    readonly logRange: number,
  ) {
    this.client = clientOf(rpcUrl, false);
    this.many = clientOf(rpcUrl, { batchSize: BATCH });
  }

  /**
   * Refuses to start when the network, CoW's contracts, the tokens or our own contracts are not what this service was written for. `others`:
   * earlier versions of ours for repeated orders. Where ours don't stand yet, `repeat` is null and `stops` is false.
   */
  async checkAtBoot(others: readonly Address[]): Promise<{ repeat: RepeatOrder | null; stops: boolean; all: RepeatOrder[] }> {
    const chainId = await this.client.getChainId();
    if (chainId !== CHAIN.id)
      throw new Error(`onchain_desk.wrong_chain: this network is ${chainId}; only ${CHAIN.id} (${CHAIN.name}) is allowed`);
    for (const [name, { address, codeHash }] of Object.entries(COW)) {
      const code = await this.client.getCode({ address });
      if (code === undefined || keccak256(code) !== codeHash)
        throw new Error(`onchain_desk.contract_changed: the code of ${name} at ${address} is not the one this service was checked with`);
    }
    for (const token of TOKENS) {
      const [decimals, feedDecimals] = await Promise.all([
        this.client.readContract({ address: token.address, abi: TOKEN_ABI, functionName: 'decimals' }),
        this.client.readContract({ address: token.feed, abi: FEED_ABI, functionName: 'decimals' }),
      ]);
      if (decimals !== token.decimals || feedDecimals !== FEED_DECIMALS)
        throw new Error(`onchain_desk.token_changed: ${token.symbol} or its price feed has other decimals`);
    }
    const earlier: RepeatOrder[] = [];
    for (const address of others) earlier.push(await this.limitsOf(address));
    const repeatAddress = NETWORK.ours.repeatOrder;
    const [repeats, stops] = await Promise.all([repeatAddress, NETWORK.ours.stopOrder].map((address) => this.stands(address)));
    // A stop reads its feeds from the other one.
    if (!repeats) return { repeat: null, stops: false, all: earlier };
    const repeat = await this.limitsOf(repeatAddress);
    for (const token of TOKENS) {
      const [feed, maxAge, decimals] = await this.client.readContract({
        address: repeatAddress,
        abi: REPEAT_ABI,
        functionName: 'sources',
        args: [token.address],
      });
      if (lower(feed) !== lower(token.feed) || maxAge !== token.maxPriceAge || decimals !== token.decimals)
        throw new Error(`onchain_desk.repeat_order_wrong: our contract prices ${token.symbol} in another way`);
    }
    return { repeat, stops: stops === true, all: [repeat, ...earlier] };
  }

  /** An address that follows from a contract's own code (CREATE2) holds that code or nothing. */
  private async stands(address: Address): Promise<boolean> {
    return (await this.client.getCode({ address })) !== undefined;
  }

  /** What one of our own contracts for repeated orders allows. */
  private async limitsOf(address: Address): Promise<RepeatOrder> {
    if (!(await this.stands(address))) throw new Error(`onchain_desk.repeat_order_missing: no contract at ${address}`);
    const ours = { address, abi: REPEAT_ABI } as const;
    const [accounts, maxOpenFor, maxToleranceBps] = await Promise.all([
      this.client.readContract({ ...ours, functionName: 'ACCOUNTS' }),
      this.client.readContract({ ...ours, functionName: 'MAX_OPEN_FOR' }),
      this.client.readContract({ ...ours, functionName: 'MAX_TOLERANCE_BPS' }),
    ]);
    if (lower(accounts) !== lower(COW.accounts.address))
      throw new Error('onchain_desk.repeat_order_wrong: our contract was made for other order accounts');
    return { address: lower(address), maxOpenFor, maxToleranceBps };
  }

  latest(): Promise<Header> {
    return this.reading(async () => headerOf(await this.client.getBlock({ blockTag: 'latest' })));
  }

  /** The newest block that this node calls final. Whether it belongs to the chain we work with is for `Line` to prove. */
  final(): Promise<Header> {
    return this.reading(async () => headerOf(await this.client.getBlock({ blockTag: 'finalized' })));
  }

  /**
   * The newest block, for a decision. A node that stands still would make every old price look fresh, because prices are compared with
   * the chain's own time. Our clock only tells that the node has stopped; it decides nothing else.
   */
  async current(): Promise<Header> {
    const block = await this.latest();
    if (behind(block)) throw chainUnavailable(new Error('the node stands still'));
    return block;
  }

  /** Null when the node we reached does not have this block (yet). */
  async block(which: bigint | Hex): Promise<Header | null> {
    try {
      return headerOf(await this.client.getBlock(typeof which === 'bigint' ? { blockNumber: which } : { blockHash: which }));
    } catch (err) {
      if (err instanceof BlockNotFoundError) return null;
      throw chainUnavailable(err);
    }
  }

  /** Several blocks by their numbers. A null is not known by the node that was asked, and any of them may be on another branch. */
  headers(numbers: readonly bigint[]): Promise<(Header | null)[]> {
    return this.reading(() =>
      Promise.all(
        numbers.map((blockNumber) =>
          this.many.getBlock({ blockNumber }).then(headerOf, (err: unknown) => {
            if (err instanceof BlockNotFoundError) return null;
            throw err;
          }),
        ),
      ),
    );
  }

  /**
   * What CoW's three contracts reported in one block, asked by its hash: a node that does not have this very block refuses, and does not
   * answer "nothing".
   */
  async eventsIn(block: Pick<Header, 'number' | 'hash' | 'time' | 'mayHold'>): Promise<ChainEvent[]> {
    if (!block.mayHold) return [];
    return this.reading(async () => {
      const logs = await this.many.request({
        method: 'eth_getLogs',
        params: [{ address: SOURCES, topics: [TOPICS], blockHash: block.hash }],
      });
      return logs.flatMap((log) => reportIn(block, log));
    });
  }

  /**
   * The same, proven: this block with everything that anybody reported in it, held against the block's own summary. Null when the two don't agree, for then
   * whoever answers has left something out. It costs more, so it is asked where a block may hold something of ours and shows nothing.
   */
  async everythingIn(block: Pick<Header, 'number' | 'hash' | 'time'>): Promise<ChainEvent[] | null> {
    return this.reading(async () => {
      const [is, logs] = await Promise.all([
        this.many.getBlock({ blockHash: block.hash }),
        this.many.request({ method: 'eth_getLogs', params: [{ blockHash: block.hash }] }),
      ]);
      if (is.logsBloom === null || lower(is.logsBloom) !== bloomOf(logs.filter((log) => log.blockHash === block.hash))) return null;
      return logs.filter((log) => SOURCES.some((source) => lower(source) === lower(log.address))).flatMap((log) => reportIn(block, log));
    });
  }

  /**
   * The same over many blocks by their numbers, in the order it happened. Whoever answers may not have them all and leave them out, so
   * nothing may be concluded from what is missing here.
   */
  events(from: bigint, to: bigint): Promise<ChainEvent[]> {
    return this.reading(() => this.readEvents(from, to));
  }

  private async readEvents(from: bigint, to: bigint): Promise<ChainEvent[]> {
    const logs = await this.client.request({
      method: 'eth_getLogs',
      params: [{ address: SOURCES, topics: [TOPICS], fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}` }],
    });
    const found: ChainEvent[] = [];
    const times = new Map<Hex, bigint>();
    for (const log of logs) {
      if (log.blockNumber === null || log.logIndex === null || log.transactionHash === null) continue;
      const event = readEvent(log.data, log.topics);
      if (event === null) continue;
      const at = { block: BigInt(log.blockNumber), logIndex: Number(log.logIndex), tx: log.transactionHash };
      if (!('time' in event)) {
        found.push({ ...event, ...at });
        continue;
      }
      const time = times.get(log.blockNumber) ?? (await this.client.getBlock({ blockNumber: at.block })).timestamp;
      times.set(log.blockNumber, time);
      found.push({ ...event, ...at, time });
    }
    return found.sort((a, b) => (a.block === b.block ? a.logIndex - b.logIndex : a.block < b.block ? -1 : 1));
  }

  /** The order account of a wallet. It follows from the wallet's address and never changes. */
  async accountOf(wallet: Address): Promise<Address> {
    const known = this.accounts.get(lower(wallet));
    if (known !== undefined) return known;
    const account = await this.reading(async () =>
      lower(await this.client.readContract({ address: COW.accounts.address, abi: ACCOUNTS_ABI, functionName: 'proxyOf', args: [wallet] })),
    );
    if (this.accounts.size >= MOST_ACCOUNTS) this.accounts.clear();
    this.accounts.set(lower(wallet), account);
    return account;
  }

  code(address: Address): Promise<Hex | undefined> {
    return this.reading(() => this.client.getCode({ address }));
  }

  /** With `at` the answer is from that block, and a node that does not have it fails instead of answering from an older one. */
  balance(token: Address, owner: Address, at?: bigint | Hex): Promise<bigint> {
    return this.reading(
      () => this.client.readContract({ address: token, abi: TOKEN_ABI, functionName: 'balanceOf', args: [owner], ...from(at) }),
      at,
    );
  }

  /** The network's own coin, in wei. */
  fuel(owner: Address, at?: bigint | Hex): Promise<bigint> {
    return this.reading(() => this.client.getBalance({ address: owner, ...from(at) }), at);
  }

  allowance(token: Address, { owner, spender }: { owner: Address; spender: Address }, at?: bigint | Hex): Promise<bigint> {
    return this.reading(
      () => this.client.readContract({ address: token, abi: TOKEN_ABI, functionName: 'allowance', args: [owner, spender], ...from(at) }),
      at,
    );
  }

  /** What became of an order: nothing yet, so much traded, or its owner made it impossible. */
  filled(uid: Hex, at?: bigint | Hex): Promise<Filled> {
    return this.reading(async () => {
      const call = {
        address: COW.settlement.address,
        abi: SETTLEMENT_ABI,
        functionName: 'filledAmount',
        args: [uid],
        ...from(at),
      } as const;
      return readFilled(await this.many.readContract(call));
    }, at);
  }

  /** Whether this wallet has sent something that no block holds yet, as far as our node knows. */
  sendsNow(wallet: Address): Promise<boolean> {
    return this.reading(async () => {
      const count = (blockTag: 'pending' | 'latest') => this.client.getTransactionCount({ address: wallet, blockTag });
      const [all, held] = await Promise.all([count('pending'), count('latest')]);
      return all > held;
    });
  }

  planAgreed(account: Address, plan: Hex, at?: bigint | Hex): Promise<boolean> {
    return this.reading(
      () =>
        this.client.readContract({
          address: COW.composable.address,
          abi: COMPOSABLE_ABI,
          functionName: 'singleOrders',
          args: [account, plan],
          ...from(at),
        }),
      at,
    );
  }

  /** An account can also agree to many orders at once, with one number for all of them. We don't read those. Null when there is none. */
  root(account: Address, at?: bigint | Hex): Promise<Hex | null> {
    return this.reading(async () => {
      const call = { address: COW.composable.address, abi: COMPOSABLE_ABI, functionName: 'roots', args: [account], ...from(at) } as const;
      const root = await this.client.readContract(call);
      return BigInt(root) === 0n ? null : root;
    }, at);
  }

  /** The schedule that lets the parts be fetched. `wallet` is null when there is none. */
  schedule(id: Hex, at?: bigint | Hex): Promise<{ epoch: bigint; wallet: Address | null }> {
    return this.reading(async () => {
      const [, epoch, funder] = await this.client.readContract({
        address: COW.poller.address,
        abi: POLLER_ABI,
        functionName: 'schedules',
        args: [id],
        ...from(at),
      });
      return { epoch, wallet: BigInt(funder) === 0n ? null : lower(funder) };
    }, at);
  }

  /**
   * The newest Chainlink price with 8 decimals and when it was made, or null when our contracts wouldn't go by it at `now` (`counts`), or the feed counts in
   * other units than it did.
   */
  priced(token: Token, now: bigint, block?: Hex): Promise<Price | null> {
    return this.reading(async () => {
      const feed = { address: token.feed, abi: FEED_ABI, ...from(block) } as const;
      const read = await Promise.all([
        this.client.readContract({ ...feed, functionName: 'latestRoundData' }),
        this.client.readContract({ ...feed, functionName: 'decimals' }),
      ]).catch((err: unknown) => {
        // A feed that refuses to say has no price, for our contracts as well.
        if (reverted(err)) return null;
        throw err;
      });
      if (read === null) return null;
      const [[, answer, , at], decimals] = read;
      return decimals === FEED_DECIMALS && counts({ answer, at }, now, token.maxPriceAge) ? { answer, at } : null;
    }, block);
  }
  /**
   * When there was no price of this token for our contracts, as far as that ended less than a day ago (`gapsIn`). A round that the feed doesn't know ends
   * the search, and what was found up to there is said.
   */
  gaps(token: Token, now: bigint, block?: Hex): Promise<readonly Gap[]> {
    return this.reading(async () => {
      const feed = { address: token.feed, abi: FEED_ABI, ...from(block) } as const;
      const [newest, answer, , at] = await this.client.readContract({ ...feed, functionName: 'latestRoundData' });
      const rounds: Price[] = [{ answer, at }];
      const found = () => gapsIn(rounds, BigInt(token.maxPriceAge), now);
      let last = newest;
      for (let page = 0; page < PAGES; page += 1) {
        const next = last % PHASE > 1n ? last - 1n : await this.lastBefore(token.feed, last / PHASE, block);
        if (next === null) break;
        const ids = Array.from({ length: Number(least(BigInt(ROUNDS), next % PHASE)) }, (_, i) => next - BigInt(i));
        for (const round of await Promise.all(ids.map((id) => this.round(token.feed, id, { now, block })))) {
          if (round === null) return found();
          // The contract before went on by itself after the feed had left it. Nobody asked for those.
          if (round.at > must(rounds.at(-1), 'a round').at) continue;
          rounds.push(round);
          if (now - round.at > DAY && isPrice(round.answer)) return found();
        }
        last = must(ids.at(-1), 'a round');
      }
      return found();
    }, block);
  }
  private readonly rounds = new Map<string, Price>();
  private async round(feed: Address, id: bigint, { now, block }: { now: bigint; block: Hex | undefined }): Promise<Price | null> {
    const name = `${feed}:${id}`,
      known = this.rounds.get(name);
    if (known !== undefined) return known;
    const read = await this.many
      .readContract({ address: feed, abi: FEED_ABI, functionName: 'getRoundData', args: [id], ...from(block) })
      .then(([, answer, , at]) => (at === 0n ? null : { answer, at }), silence);
    if (read !== null && now - read.at > ROUND_FINAL) {
      if (this.rounds.size >= PAGES * ROUNDS * TOKENS.length) this.rounds.clear();
      this.rounds.set(name, read);
    }
    return read;
  }
  /** The last round of the contract that the feed asked before this one. */
  private async lastBefore(feed: Address, phase: bigint, block: Hex | undefined): Promise<bigint | null> {
    if (phase <= 1n) return null;
    const before = await this.client
      .readContract({ address: feed, abi: FEED_ABI, functionName: 'phaseAggregators', args: [Number(phase - 1n)], ...from(block) })
      .catch(silence);
    if (before === null || BigInt(before) === 0n) return null;
    const count = await this.client
      .readContract({ address: before, abi: FEED_ABI, functionName: 'latestRound', ...from(block) })
      .catch(silence);
    return count === null || count % PHASE === 0n ? null : (phase - 1n) * PHASE + (count % PHASE);
  }
  price = async (token: Token, now: bigint, block?: Hex): Promise<bigint | null> => (await this.priced(token, now, block))?.answer ?? null;

  /** Whether a transaction of this wallet would go through now. */
  async wouldPass(from: Address, to: Address, data: Hex): Promise<boolean> {
    try {
      await this.client.call({ account: from, to, data });
      return true;
    } catch (err) {
      if (reverted(err)) return false;
      throw chainUnavailable(err);
    }
  }

  /** Asks CoW's contract for the trade an order allows now, with the signature that proves it. */
  async ask(account: Address, params: PlanParams, at?: bigint | Hex): Promise<Asked> {
    return typeof at === 'string' ? fromAny(() => this.askOnce(account, params, at)) : this.askOnce(account, params, at);
  }
  private async askOnce(account: Address, params: PlanParams, at?: bigint | Hex): Promise<Asked> {
    const call = { abi: COMPOSABLE_ABI, functionName: 'getTradeableOrderWithSignature' } as const;
    try {
      const { data } = await this.client.call({
        to: COW.composable.address,
        data: encodeFunctionData({ ...call, args: [account, params, '0x', []] }),
        gas: READ_GAS,
        ...from(at),
      });
      const [order, signature] = decodeFunctionResult({ ...call, data: data ?? '0x' });
      return { at: 'order', order, signature };
    } catch (err) {
      const no = refusalIn(err);
      if (no === null) throw err;
      const args: readonly unknown[] = no.args ?? [];
      const reason = String(args.at(-1) ?? no.errorName);
      switch (no.errorName) {
        case 'PollTryAtEpoch':
          return { at: 'later', time: Number(args[0]), reason };
        case 'PollTryNextBlock':
        case 'PollTryAtBlock':
          return { at: 'soon', reason };
        case 'SingleOrderNotAuthed':
          return { at: 'over', reason: 'stopped by its owner' };
        default:
          return { at: 'unsure', reason };
      }
    }
  }

  /** `at`: the block that the question names. By its hash, another node may have what this one does not. */
  private async reading<T>(read: () => Promise<T>, at?: bigint | Hex): Promise<T> {
    try {
      return typeof at === 'string' ? await fromAny(read) : await read();
    } catch (err) {
      throw chainUnavailable(err);
    }
  }
}
