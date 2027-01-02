import { lowerHex, messageOf } from '@intafaced/feature-kit';
import {
  DEPLOYER,
  PRACTICE_POOL_ABI,
  PRACTICE_POOL_DOMAIN,
  PRACTICE_PRICE_ABI,
  PRICE_PLACE,
  SAVINGS_ABI,
  firstSavingsPlace,
  savingsPlace,
  type Place,
  type SavingsAt,
  type TokenDomain,
} from '@intafaced/savings-pool';
import {
  BaseError,
  ContractFunctionZeroDataError,
  createPublicClient,
  createTestClient,
  defineChain,
  domainSeparator,
  getAddress,
  http,
  parseAbi,
  parseEther,
  parseEventLogs,
  verifyTypedData,
  type Address,
  type Hex,
  type PrivateKeyAccount,
  type PublicClient,
  type TransactionReceipt,
} from 'viem';
import type { TypedData } from '@intafaced/savings-pool';
import type { Settings } from './env.js';

const TOKEN_ABI = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'function authorizationState(address authorizer, bytes32 nonce) view returns (bool)',
  'event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)',
  'function name() view returns (string)',
  'function version() view returns (string)',
  'function decimals() view returns (uint8)',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  'function nonces(address owner) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function balanceOf(address owner) view returns (uint256)',
]);
/** One block. Everything that is asked "at" it is asked by its hash, so two answers can't be of two branches. */
export interface Block {
  readonly number: bigint;
  readonly hash: Hex;
  /** The network's own clock, in seconds. */
  readonly time: bigint;
}
export interface Head {
  readonly newest: Block;
  /** The newest one that nothing can take back. */
  readonly final: Block;
}
/** What somebody has in a pool, at one block. */
export interface Position {
  readonly shares: bigint;
  readonly worth: bigint;
  /** What the pool would pay them this second. */
  readonly pays: bigint;
  /** Our contract may bring it back. */
  readonly allowed: boolean;
}
/** Where somebody's savings lie, and the contract of ours that moves them. */
export interface Held {
  readonly pool: Address;
  readonly savings: Address;
}
/** `price` in hundred-millionths, null: nobody has said it lately. `isOne`: money goes in at it. */
export interface Dollar {
  readonly price: bigint | null;
  readonly isOne: boolean;
}
export interface PoolNow {
  readonly has: bigint;
  readonly lent: bigint;
  /** For a year, in millionths. */
  readonly rate: bigint;
}
export type Happened =
  | {
      readonly kind: 'run';
      readonly way: 'in' | 'out';
      readonly wallet: Address;
      readonly run: Hex;
      readonly units: bigint;
      readonly tx: Hex;
      readonly block: bigint;
      readonly log: number;
    }
  | {
      readonly kind: 'flow';
      readonly is: 'in' | 'out' | 'gift';
      readonly pool: Address;
      readonly wallet: Address;
      readonly units: bigint;
      /** Below zero: they went. */
      readonly shares: bigint;
      readonly block: bigint;
      readonly log: number;
    }
  | { readonly kind: 'loss'; readonly pool: Address; readonly units: bigint; readonly block: bigint; readonly log: number };

const NOBODY = '0x0000000000000000000000000000000000000000';
/** As our contract has them (`Savings.sol`): outside of these it takes nothing in. A little sooner than it, so that nothing is sent that it refuses. */
const [LOWEST_PRICE, HIGHEST_PRICE, PRICE_LASTS] = [99_000_000n, 101_000_000n, 25n * 3_600n - 300n];
/** No allowance of ours is ever used up: it is this or none. */
const ENOUGH = 2n ** 255n;

/** Everything we ask the network. */
export class Network {
  /** Our contract, by the one address that proves how it was made. Whoever signs now signs for this one. */
  readonly savings: Address;
  /** Our first one. What was signed for it stays there. */
  readonly first: Address;
  /** Each of them, with how it is made. */
  readonly places: ReadonlyMap<Address, Place>;
  readonly dollars: TokenDomain;
  /** What the pool calls itself in a permit for its shares. */
  readonly poolIs: Pick<TokenDomain, 'name' | 'version'>;
  private constructor(
    readonly client: PublicClient,
    readonly at: Settings['network'],
    { dollars, poolIs }: Pick<Network, 'dollars' | 'poolIs'>,
  ) {
    this.dollars = dollars;
    this.poolIs = poolIs;
    const [now, first] = [savingsPlace(at.token), firstSavingsPlace(at.token)];
    this.savings = lowerHex(now.address);
    this.first = lowerHex(first.address);
    this.places = new Map([
      [this.savings, now],
      [this.first, first],
    ]);
  }
  /** Which contract this was signed for. */
  readonly of = ({ savings }: { readonly savings: Address | null }): Address => savings ?? this.first;
  readonly here = (signed: { readonly savings: Address | null }): SavingsAt => ({ chainId: this.at.chainId, savings: this.of(signed) });

  /** Refuses a node of another network, and dollars that wouldn't understand what we let people sign. */
  static async open(at: Settings['network'], pool: Address | null): Promise<Network> {
    const chain = defineChain({
      id: at.chainId,
      name: at.name,
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrls: { default: { http: [at.node] } },
    });
    const transport = http(at.node, { timeout: 10_000, retryCount: 1, batch: { batchSize: 100 } });
    const client: PublicClient = createPublicClient({ chain, transport, cacheTime: 0 });
    const token = { address: at.token, abi: TOKEN_ABI } as const;
    const [chainId, name, version, decimals, separator] = await Promise.all([
      client.getChainId(),
      client.readContract({ ...token, functionName: 'name' }),
      // Not every token says it, and then it is the first.
      client.readContract({ ...token, functionName: 'version' }).catch(() => '1'),
      client.readContract({ ...token, functionName: 'decimals' }),
      client.readContract({ ...token, functionName: 'DOMAIN_SEPARATOR' }),
    ]).catch((cause: unknown) => {
      throw new Error('savings.token_refused: these dollars don’t take permits, or the node doesn’t answer', { cause });
    });
    if (chainId !== at.chainId) throw new Error(`savings.other_network: the node is of network ${chainId}, not of ${at.chainId}`);
    if (decimals !== 6) throw new Error('savings.token_refused: these dollars don’t have six decimals');
    const domain = { name, version, chainId, verifyingContract: getAddress(at.token) };
    if (domainSeparator({ domain }) !== separator)
      throw new Error('savings.token_refused: the token doesn’t check signatures the way it says');
    return new Network(client, at, { dollars: domain, poolIs: pool === null ? PRACTICE_POOL_DOMAIN : await poolIs(client, { pool, at }) });
  }

  /** On a practice network of ours the coins for its fees come from the network itself. Refused by any other node. It takes keys of ours, never an address. */
  async practise(who: readonly PrivateKeyAccount[]): Promise<void> {
    const version = await this.client.request({ method: 'web3_clientVersion' });
    if (!/^anvil\//i.test(version)) throw new Error('savings.practice_refused: that node is no practice network');
    const anvil = createTestClient({ mode: 'anvil', chain: this.client.chain, transport: http(this.at.node) });
    for (const { address } of who)
      if ((await this.client.getBalance({ address })) < parseEther('10')) await anvil.setBalance({ address, value: parseEther('1000') });
  }
  /** Whether anything is at this address, as of this block. */
  readonly isThere = async (address: Address, at?: Pick<Block, 'number'>): Promise<boolean> =>
    ((await this.client.getCode(at === undefined ? { address } : { address, blockNumber: at.number })) ?? '0x') !== '0x';
  readonly making = (place: Place) => ({ to: DEPLOYER, data: place.deployment });

  private async block(which: { blockTag: 'latest' | 'finalized' } | { blockNumber: bigint }): Promise<Block> {
    const { number, hash, timestamp } = await this.client.getBlock(which);
    return { number, hash, time: timestamp };
  }
  async head(): Promise<Head> {
    const [newest, final] = await Promise.all([this.block({ blockTag: 'latest' }), this.block({ blockTag: 'finalized' })]);
    return { newest, final };
  }
  /** How many transactions this address has made, as of this block. `pending`: with those that wait for one. */
  readonly madeBy = (address: Address, at: Pick<Block, 'hash'> | 'pending'): Promise<bigint> =>
    this.client
      .getTransactionCount(at === 'pending' ? { address, blockTag: 'pending' } : { address, blockHash: at.hash, requireCanonical: true })
      .then(BigInt);
  readonly newest = (): Promise<Block> => this.block({ blockTag: 'latest' });
  readonly newestNumber = (): Promise<bigint> => this.client.getBlockNumber({ cacheTime: 0 });
  /**
   * What was asked of one block, by its hash. While a practice network makes the next block, it can answer such a question by that one, which isn't in its
   * list yet. Once it is there, the same question is answered right. So if the next one came while we asked, everything is asked once more. `before`: its
   * newest number, from before the first question.
   */
  async exactlyAt<T>(at: Pick<Block, 'number'>, before: bigint, ask: () => Promise<T>): Promise<T> {
    const answer = await ask();
    return before <= at.number && (await this.newestNumber()) > at.number ? ask() : answer;
  }
  readonly blockAt = (number: bigint): Promise<Block> => this.block({ blockNumber: number });

  async position({ pool, savings }: Held, who: Address, at: Pick<Block, 'hash'>): Promise<Position> {
    const ask = { address: pool, abi: PRACTICE_POOL_ABI, blockHash: at.hash, requireCanonical: true } as const;
    const [shares, pays, allowed] = await Promise.all([
      this.client.readContract({ ...ask, functionName: 'balanceOf', args: [who] }),
      this.client.readContract({ ...ask, functionName: 'maxWithdraw', args: [who] }),
      this.client.readContract({ ...ask, functionName: 'allowance', args: [who, savings] }),
    ]);
    const worth = shares === 0n ? 0n : await this.client.readContract({ ...ask, functionName: 'convertToAssets', args: [shares] });
    return { shares, worth, pays: pays < worth ? pays : worth, allowed: allowed >= ENOUGH };
  }
  /** How a practice pool stands. A real one says it in words of its own, which belong here once there is one. */
  async pool(pool: Address, at: Pick<Block, 'hash'>): Promise<PoolNow> {
    const ask = { address: pool, abi: PRACTICE_POOL_ABI, blockHash: at.hash, requireCanonical: true } as const;
    const [has, lent, rate] = await Promise.all([
      this.client.readContract({ ...ask, functionName: 'totalAssets' }),
      this.client.readContract({ ...ask, functionName: 'lent' }),
      this.client.readContract({ ...ask, functionName: 'rateNow' }),
    ]);
    return { has, lent, rate };
  }
  /** The dollars that lie in their wallet. */
  has = (who: Address, at: Pick<Block, 'hash'>): Promise<bigint> =>
    this.client.readContract({
      address: this.at.token,
      abi: TOKEN_ABI,
      functionName: 'balanceOf',
      args: [who],
      blockHash: at.hash,
      requireCanonical: true,
    });
  /** Whether the dollars have taken this number of a payment from their wallet, as of this block. */
  isPaid = (who: Address, pays: Hex, at: Pick<Block, 'hash'>): Promise<boolean> =>
    this.client.readContract({
      address: this.at.token,
      abi: TOKEN_ABI,
      functionName: 'authorizationState',
      args: [who, pays],
      blockHash: at.hash,
      requireCanonical: true,
    });
  /** How many shares the pool takes for exactly so many dollars, rounded up. Interest makes it fewer, and only a loss makes it more. */
  costs = (pool: Address, units: bigint, at: Pick<Block, 'hash'>): Promise<bigint> =>
    this.client.readContract({
      address: pool,
      abi: PRACTICE_POOL_ABI,
      functionName: 'previewWithdraw',
      args: [units],
      blockHash: at.hash,
      requireCanonical: true,
    });
  /** The same at any block there ever was. Before these dollars were made, nobody had any. */
  hadThen = async (who: Address, at: Block): Promise<bigint> =>
    (await this.isThere(lowerHex(this.at.token), at)) ? this.has(who, at) : 0n;
  /** This contract may take dollars out of their wallet, as their plan says. */
  mayTake = async (savings: Address, who: Address, at: Pick<Block, 'hash'>): Promise<boolean> =>
    (await this.client.readContract({
      address: this.at.token,
      abi: TOKEN_ABI,
      functionName: 'allowance',
      args: [who, savings],
      blockHash: at.hash,
      requireCanonical: true,
    })) >= ENOUGH;
  /** The next numbers of a permit at the dollars and at the pool. A pool that isn't made yet has given none. */
  async permitNonces(pool: Address, who: Address): Promise<{ readonly dollars: bigint; readonly shares: bigint }> {
    const [dollars, shares] = await Promise.all([
      this.client.readContract({ address: this.at.token, abi: TOKEN_ABI, functionName: 'nonces', args: [who] }),
      this.isThere(pool).then((there) =>
        there ? this.client.readContract({ address: pool, abi: PRACTICE_POOL_ABI, functionName: 'nonces', args: [who] }) : 0n,
      ),
    ]);
    return { dollars, shares };
  }
  /** The lowest number of a plan by which money can still go in. */
  lowest = (savings: Address, who: Address, at?: Pick<Block, 'hash'>): Promise<bigint> =>
    this.client.readContract({
      address: savings,
      abi: SAVINGS_ABI,
      functionName: 'lowest',
      args: [who],
      ...(at === undefined ? {} : { blockHash: at.hash, requireCanonical: true }),
    });
  /** What a dollar trades at, and whether our contract puts money in at that. */
  async dollar(at: Block): Promise<Dollar> {
    const ask = { address: PRICE_PLACE.address, abi: PRACTICE_PRICE_ABI, blockHash: at.hash, requireCanonical: true } as const;
    const said = await this.client.readContract({ ...ask, functionName: 'latestRoundData' }).catch((err: unknown) => {
      if (nobodyThere(err)) return null;
      throw err;
    });
    if (said === null || at.time - said[3] > PRICE_LASTS) return { price: null, isOne: false };
    return { price: said[1], isOne: said[1] >= LOWEST_PRICE && said[1] <= HIGHEST_PRICE };
  }
  /** Whether its contract has taken this number, as of this block. */
  taken = (
    move: { readonly wallet: Address; readonly run: Hex; readonly way: 'in' | 'out'; readonly savings: Address | null },
    at: Pick<Block, 'hash'>,
  ): Promise<boolean> =>
    this.client.readContract({
      address: this.of(move),
      abi: SAVINGS_ABI,
      functionName: move.way === 'in' ? 'authorizationState' : 'broughtBack',
      args: [move.wallet, move.run],
      blockHash: at.hash,
      requireCanonical: true,
    });

  /** Everything that our contracts and these pools wrote down in these blocks. */
  async happened(pools: readonly Address[], range: { readonly fromBlock: bigint; readonly toBlock: bigint }): Promise<Happened[]> {
    const logs = await this.client.getLogs({ address: [...this.places.keys(), ...pools], ...range });
    const ours = parseEventLogs({ abi: SAVINGS_ABI, logs: logs.filter((log) => this.places.has(lowerHex(log.address))), strict: true });
    const theirs = parseEventLogs({
      abi: PRACTICE_POOL_ABI,
      logs: logs.filter((log) => !this.places.has(lowerHex(log.address))),
      strict: true,
    });
    const all: Happened[] = [];
    for (const log of ours)
      if (log.eventName === 'PutIn' || log.eventName === 'BroughtBack')
        all.push({
          kind: 'run',
          way: log.eventName === 'PutIn' ? 'in' : 'out',
          wallet: lowerHex(log.args.person),
          run: lowerHex(log.args.run),
          units: log.args.amount,
          tx: lowerHex(log.transactionHash),
          block: log.blockNumber,
          log: log.logIndex,
        });
    for (const log of theirs) {
      const at = { pool: lowerHex(log.address), block: log.blockNumber, log: log.logIndex };
      if (log.eventName === 'Deposit')
        all.push({ kind: 'flow', is: 'in', wallet: lowerHex(log.args.owner), units: log.args.assets, shares: log.args.shares, ...at });
      else if (log.eventName === 'Withdraw')
        all.push({ kind: 'flow', is: 'out', wallet: lowerHex(log.args.owner), units: log.args.assets, shares: -log.args.shares, ...at });
      else if (log.eventName === 'LoanLost') all.push({ kind: 'loss', units: log.args.amount, ...at });
      else if (log.eventName === 'Transfer') {
        const { from, to, value } = log.args;
        // Made and ended shares are told by the two above. To oneself, nothing changes.
        if (from === NOBODY || to === NOBODY || from === to || value === 0n) continue;
        all.push({ kind: 'flow', is: 'gift', wallet: lowerHex(from), units: 0n, shares: -value, ...at });
        all.push({ kind: 'flow', is: 'gift', wallet: lowerHex(to), units: 0n, shares: value, ...at });
      }
    }
    return all;
  }
  /** What they paid in these blocks, with a permission for that one payment. What they moved to trading, to savings or to another place of theirs is no payment. */
  async paid(authorizer: Address, range: { readonly fromBlock: bigint; readonly toBlock: bigint }): Promise<bigint> {
    const its = { address: this.at.token, abi: TOKEN_ABI, strict: true, ...range } as const;
    const [used, left] = await Promise.all([
      this.client.getContractEvents({ ...its, eventName: 'AuthorizationUsed', args: { authorizer } }),
      this.client.getContractEvents({ ...its, eventName: 'Transfer', args: { from: authorizer } }),
    ]);
    // The token writes the transfer right after the permission it took.
    const after = new Set(used.map((log) => `${log.transactionHash} ${log.logIndex + 1}`));
    const payments = left.filter((log) => after.has(`${log.transactionHash} ${log.logIndex}`) && !this.places.has(lowerHex(log.args.to)));
    return payments.reduce((sum, log) => sum + log.args.value, 0n);
  }
  /** Whether a transaction is in a block and changed nothing there. One that the network doesn't know hasn't. */
  async failed(tx: Hex): Promise<boolean> {
    return (await this.receipt(tx))?.status === 'reverted';
  }
  /** What the network took for a transaction. Null: it doesn't know it. */
  async fee(tx: Hex): Promise<bigint | null> {
    const receipt = await this.receipt(tx);
    return receipt === null ? null : receipt.gasUsed * receipt.effectiveGasPrice;
  }
  /** Of the block that a transaction is in. Null: it is in none. */
  async receipt(tx: Hex): Promise<TransactionReceipt | null> {
    try {
      return await this.client.getTransactionReceipt({ hash: tx });
    } catch (err) {
      if (/could not be found/i.test(messageOf(err))) return null;
      throw err;
    }
  }
}

async function poolIs(
  client: PublicClient,
  { pool, at }: { pool: Address; at: Settings['network'] },
): Promise<{ name: string; version: string }> {
  const it = { address: pool, abi: TOKEN_ABI } as const;
  const [name, version, separator] = await Promise.all([
    client.readContract({ ...it, functionName: 'name' }),
    client.readContract({ ...it, functionName: 'version' }).catch(() => '1'),
    client.readContract({ ...it, functionName: 'DOMAIN_SEPARATOR' }),
  ]);
  if (domainSeparator({ domain: { name, version, chainId: at.chainId, verifyingContract: getAddress(pool) } }) !== separator)
    throw new Error('savings.pool_refused: that pool doesn’t take permits for its shares the way it says');
  return { name, version };
}

/** The network says that there is no contract where we asked one. */
export const nobodyThere = (err: unknown): boolean =>
  err instanceof BaseError && err.walk((cause) => cause instanceof ContractFunctionZeroDataError) !== null;

/** Whether this wallet signed exactly this. The app's wallets are plain keys, so nobody has to be asked. */
export async function signedBy(who: Address, data: TypedData, signature: Hex): Promise<boolean> {
  const { EIP712Domain: _, ...types } = data.types;
  try {
    const { domain, primaryType, message } = data;
    return await verifyTypedData({ address: who, domain, types, primaryType, message, signature });
  } catch {
    return false;
  }
}
