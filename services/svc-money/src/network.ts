import { Blocks, lowerHex, type BlockName, type Header } from '@intafaced/feature-kit';
import type { Coin, Room } from '@intafaced/money-contract';
import { savingsPlace } from '@intafaced/savings-pool';
import {
  BaseError,
  ContractFunctionZeroDataError,
  createPublicClient,
  defineChain,
  http,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import type { Settings } from './env.js';

export const TOKEN_ABI = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)',
  'event AuthorizationCanceled(address indexed authorizer, bytes32 indexed nonce)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address account) view returns (uint256)',
  'function authorizationState(address authorizer, bytes32 nonce) view returns (bool)',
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
export interface Numbered {
  readonly room: Room;
  readonly wallet: Address;
  readonly nonce: Hex;
}
/** The savings contract and the token each keep numbers of their own, so a number alone doesn't say which one is meant. */
export const nameOf = ({ room, wallet, nonce }: Numbered): string => `${room}:${wallet}:${nonce}`;
export interface Payment extends Numbered {
  readonly to: Address;
  /** Every amount that was signed for it. */
  readonly units: readonly bigint[];
}
/** What the token did with a number. `stopped`: this money didn't move by it, because it was cancelled or spent on something else. */
export type Fate =
  | { readonly is: 'moved'; readonly block: Block; readonly tx: Hex; readonly log: number; readonly units: bigint }
  | { readonly is: 'stopped'; readonly block: Block };

/** So much left, and when, in seconds. */
export interface Went {
  readonly units: bigint;
  readonly at: bigint;
}

const saidNothing = (err: unknown): boolean =>
  err instanceof BaseError && err.walk((one) => one instanceof ContractFunctionZeroDataError) !== null;

const PAGE = 5_000n;
const MOST_PAGES = 400;

export class Network {
  /** The only contract that puts money into savings: its address follows from its code and these dollars. */
  readonly savings: Address;
  private readonly blocks: Blocks;
  private constructor(
    private readonly client: PublicClient,
    readonly chainId: number,
    private readonly token: Address,
  ) {
    this.savings = lowerHex(savingsPlace(token).address);
    const header = async (which: { blockNumber: bigint } | { blockHash: Hex }): Promise<Header> => this.client.getBlock(which);
    this.blocks = new Blocks({ byNumber: (blockNumber) => header({ blockNumber }), byHash: (blockHash) => header({ blockHash }) });
  }

  /** Who takes the numbers of this part of the app. The transfer is the token's in any case. */
  private readonly keeper = (room: Room): Address => (room === 'save' ? this.savings : this.token);

  /** Whether these are the dollars that are looked at here. What becomes of any others nobody here can see. */
  readonly isOurs = ({ chainId, token }: Coin): boolean => chainId === this.chainId && token === this.token;

  static async open(at: Settings['network']): Promise<Network> {
    const chain = defineChain({
      id: at.chainId,
      name: at.name,
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrls: { default: { http: [at.node] } },
    });
    const transport = http(at.node, { timeout: 5_000, retryCount: 1, batch: { batchSize: 100 } });
    const client: PublicClient = createPublicClient({ chain, transport, cacheTime: 0 });
    const token = { address: at.token, abi: TOKEN_ABI } as const;
    const [chainId, decimals] = await Promise.all([
      client.getChainId(),
      client.readContract({ ...token, functionName: 'decimals' }),
      client.readContract({ ...token, functionName: 'authorizationState', args: [at.token, `0x${'0'.repeat(64)}`] }),
    ]).catch((cause: unknown) => {
      throw new Error('money.token_refused: these dollars don’t take signed payments, or the node doesn’t answer', { cause });
    });
    if (chainId !== at.chainId) throw new Error(`money.other_network: the node is of network ${chainId}, not of ${at.chainId}`);
    if (decimals !== 6) throw new Error('money.token_refused: these dollars don’t have six decimals');
    return new Network(client, chainId, at.token);
  }

  private async block(which: { blockTag: 'latest' | 'finalized' } | { blockHash: Hex }): Promise<Block> {
    const { number, hash, timestamp } = await this.client.getBlock(which);
    return { number, hash, time: timestamp };
  }
  async head(): Promise<Head> {
    const [newest, final] = await Promise.all([this.block({ blockTag: 'latest' }), this.block({ blockTag: 'finalized' })]);
    return { newest, final };
  }
  readonly newest = (): Promise<Block> => this.block({ blockTag: 'latest' });
  /** Whether the one lies on the branch of the other. Whoever answers, nobody can get it wrong. */
  readonly under = (old: BlockName, tip: BlockName): Promise<boolean> => this.blocks.under(old, tip);

  has = (wallet: Address, at: Block): Promise<bigint> =>
    this.client.readContract({
      address: this.token,
      abi: TOKEN_ABI,
      functionName: 'balanceOf',
      args: [wallet],
      blockHash: at.hash,
      requireCanonical: true,
    });
  /** Which of these numbers have been taken, as of this block, each by its `nameOf`. */
  async taken(numbers: readonly Numbered[], at: Block): Promise<ReadonlySet<string>> {
    const said = await Promise.all(
      numbers.map(async ({ room, wallet, nonce }) => {
        const keeper = this.keeper(room);
        const there = { blockHash: at.hash, requireCanonical: true } as const;
        try {
          return await this.client.readContract({
            address: keeper,
            abi: TOKEN_ABI,
            functionName: 'authorizationState',
            args: [wallet, nonce],
            ...there,
          });
        } catch (err) {
          if (!saidNothing(err) || (await this.client.getCode({ address: keeper, ...there })) !== undefined) throw err;
          // As of this block the contract isn't there yet, so it has taken nothing. On a new network, or with new savings, the final block is that old.
          return false;
        }
      }),
    );
    return new Set(numbers.flatMap((one, i) => (said[i] ? nameOf(one) : [])));
  }

  /**
   * What became of a number that is taken as of this block: looked for from there backwards, because it is nearly always in the first page. The node that
   * shows the event can be on another branch than the one that knew the number, and there it can have had another end. So its block has to lie under ours.
   */
  async fate({ to, units, ...numbered }: Payment, at: Block): Promise<Fate> {
    const { block, moved } = await this.tookIt(numbered, at);
    // A wallet can sign the same number for something else. Only what was signed for this is this promise.
    return moved !== null && lowerHex(moved.args.to) === to && units.includes(moved.args.value)
      ? { is: 'moved', block, tx: lowerHex(moved.transactionHash), log: moved.logIndex, units: moved.args.value }
      : { is: 'stopped', block };
  }
  /** What left with a number that is taken as of this block, to whomever, and when. */
  async wentWith(numbered: Numbered, at: Block): Promise<Went> {
    const { block, moved } = await this.tookIt(numbered, at);
    return { units: moved?.args.value ?? 0n, at: block.time };
  }
  /** `moved` null: it was cancelled. */
  private async tookIt({ room, wallet, nonce }: Numbered, at: Block) {
    const ofIt = { address: this.keeper(room), abi: TOKEN_ABI, args: { authorizer: wallet, nonce }, strict: true } as const;
    let toBlock = at.number;
    for (let page = 0; page < MOST_PAGES; page++) {
      const range = { fromBlock: toBlock >= PAGE ? toBlock - PAGE + 1n : 0n, toBlock };
      const [used, cancelled] = await Promise.all([
        this.client.getContractEvents({ ...ofIt, ...range, eventName: 'AuthorizationUsed' }),
        this.client.getContractEvents({ ...ofIt, ...range, eventName: 'AuthorizationCanceled' }),
      ]);
      const log = used[0] ?? cancelled[0];
      if (log === undefined) {
        if (range.fromBlock === 0n) break;
        toBlock = range.fromBlock - 1n;
        continue;
      }
      if (!(await this.under({ number: log.blockNumber, hash: log.blockHash }, at)))
        throw new Error('the block that shows it isn’t on the branch that was asked about');
      const block = await this.block({ blockHash: log.blockHash });
      if (log.eventName === 'AuthorizationCanceled') return { block, moved: null };
      // The transfer that belongs to a number comes right after it.
      const moved = await this.client.getContractEvents({
        address: this.token,
        abi: TOKEN_ABI,
        eventName: 'Transfer',
        args: { from: wallet },
        blockHash: log.blockHash,
        strict: true,
      });
      const next = moved.find((m) => m.transactionHash === log.transactionHash && m.logIndex === log.logIndex + 1);
      // The token writes the two in one go, so a node that shows only the first hasn't got everything yet. That says nothing about where the money went.
      if (next === undefined) throw new Error('the token has taken the number, and the transfer that belongs to it isn’t shown');
      return { block, moved: next };
    }
    throw new Error('the token has taken the number, and the block that shows it can’t be found');
  }

  /** How many transactions of its own a wallet had sent, up to and with this block. */
  private sent = async (wallet: Address, hash: Hex): Promise<bigint> =>
    BigInt(await this.client.getTransactionCount({ address: wallet, blockHash: hash, requireCanonical: true }));
  /**
   * How many dollars left a wallet in its transaction of this number, and when. Null: as of this block it has sent none under it yet. The very block where the count
   * goes past the number is looked for, and there both sides of it are proven by hash, so a node that is behind can't make it a zero.
   */
  async wentUnder({ wallet, number }: { wallet: Address; number: bigint }, after: bigint, at: Block): Promise<Went | null> {
    if ((await this.sent(wallet, at.hash)) <= number) return null;
    let [low, high]: [bigint, BlockName] = [after, at];
    while (high.number - low > 1n) {
      const { number: middle, hash } = await this.client.getBlock({ blockNumber: (low + high.number) / 2n });
      if (!(await this.under({ number: middle, hash }, at))) throw new Error('that block isn’t on the branch that was asked about');
      if ((await this.sent(wallet, hash)) > number) high = { number: middle, hash };
      else low = middle;
    }
    const block = await this.client.getBlock({ blockHash: high.hash });
    // It was gone before anybody asked for it here, so nothing that was asked for can go under it.
    if ((await this.sent(wallet, block.parentHash)) > number) return { units: 0n, at: block.timestamp };
    const moved = await this.client.getContractEvents({
      address: this.token,
      abi: TOKEN_ABI,
      eventName: 'Transfer',
      args: { from: wallet },
      blockHash: high.hash,
      strict: true,
    });
    const its = await Promise.all(
      moved.map(async (one) => {
        const { from, nonce } = await this.client.getTransaction({ hash: one.transactionHash });
        return lowerHex(from) === wallet && BigInt(nonce) === number ? one.args.value : 0n;
      }),
    );
    return { units: its.reduce((a, b) => a + b, 0n), at: block.timestamp };
  }
}
