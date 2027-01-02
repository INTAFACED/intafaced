import { MORE_CARDS_ABI, moreCardsAddress, payOnceAddress, walletCardReceipt } from '@intafaced/personal-pay-vault';
import { Blocks, lowerHex, type BlockName, type Header } from '@intafaced/feature-kit';
import type { Coin, Room } from '@intafaced/money-contract';
import { firstSavingsPlace, savingsPlace } from '@intafaced/savings-pool';
import {
  BaseError,
  ContractFunctionZeroDataError,
  createPublicClient,
  defineChain,
  http,
  parseAbi,
  parseEventLogs,
  TransactionReceiptNotFoundError,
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

/** What `PayOnce.sol` says when dollars of a payment go back to whoever paid it. */
const BACK_ABI = parseAbi([
  'event Returned(bytes32 indexed id, address indexed payer, uint256 amount)',
  'event Refunded(bytes32 indexed id, address indexed payer, uint256 amount, uint256 ours, uint256 refunded)',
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
  /** Who signed it, where that isn't the wallet: whoever holds a card of its owner. The number is theirs. */
  readonly by?: Address | null;
}
const signer = ({ wallet, by }: Pick<Numbered, 'wallet' | 'by'>): Address => by ?? wallet;
/** The savings contract and the token each keep numbers of their own, so a number alone doesn't say which one is meant. */
export const nameOf = ({ room, wallet, nonce, by }: Numbered): string => `${room}:${signer({ wallet, by })}:${nonce}`;
export interface Payment extends Numbered {
  readonly to: Address;
}
/**
 * What the token did with a number. `stopped`: this payment didn't go by it, because it was cancelled, or because the wallet signed the same number for
 * somebody else, and that one went. `instead` says how much, and to whom.
 */
export type Fate =
  | { readonly is: 'moved'; readonly block: Block; readonly tx: Hex; readonly log: number; readonly units: bigint }
  | { readonly is: 'stopped'; readonly block: Block; readonly instead: { readonly to: Address; readonly units: bigint } | null };

/** So much left, to whom, and when, in seconds. */
export interface Went {
  readonly units: bigint;
  /** Null: nothing went, or to several at once. */
  readonly to: Address | null;
  readonly at: bigint;
}

/** One payment with a card that its owner shared. `sure`: nothing can take it back. */
export interface CardPayment {
  readonly card: Hex;
  readonly nonce: Hex;
  readonly to: Address;
  readonly units: bigint;
  readonly at: bigint;
  readonly sure: boolean;
}

const saidNothing = (err: unknown): boolean =>
  err instanceof BaseError && err.walk((one) => one instanceof ContractFunctionZeroDataError) !== null;

const PAGE = 5_000n;
const MOST_PAGES = 400;

export class Network {
  /** The only contracts that put money into savings, the newest first: each address follows from its code and these dollars. */
  readonly savings: readonly Address[];
  /** The contract of the cards that their owner shares, and the one that pays shops. */
  readonly cards: Address;
  readonly pay: Address;
  private readonly blocks: Blocks;
  private constructor(
    private readonly client: PublicClient,
    readonly chainId: number,
    private readonly token: Address,
  ) {
    this.savings = [savingsPlace(token), firstSavingsPlace(token)].map(({ address }) => lowerHex(address));
    this.pay = lowerHex(payOnceAddress(token));
    this.cards = lowerHex(moreCardsAddress(this.pay));
    const header = async (which: { blockNumber: bigint } | { blockHash: Hex }): Promise<Header> => this.client.getBlock(which);
    this.blocks = new Blocks({ byNumber: (blockNumber) => header({ blockNumber }), byHash: (blockHash) => header({ blockHash }) });
  }

  /** Who takes the numbers of this part of the app. The transfer is the token's in any case. */
  private readonly keepers = (room: Room): Address[] => (room === 'save' ? [...this.savings] : [this.token]);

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
  private readonly newestNumber = (): Promise<bigint> => this.client.getBlockNumber({ cacheTime: 0 });
  /**
   * The newest block, and what is asked of it by its hash. While a practice network makes the next block, it can answer such a question by that one, which
   * isn't in its list yet: a payment gone, and the money still there. Once it is in the list, the same question is answered right. So if the next one came
   * while we asked, everything is asked once more.
   */
  async asOfNewest<T>(ask: (block: Block) => Promise<T>): Promise<T> {
    const before = await this.newestNumber();
    const block = await this.newest();
    const answer = await ask(block);
    return before <= block.number && (await this.newestNumber()) > block.number ? ask(block) : answer;
  }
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
      numbers.map(async ({ room, nonce, ...whose }) => {
        const there = { blockHash: at.hash, requireCanonical: true } as const;
        const by = async (address: Address): Promise<boolean> => {
          try {
            return await this.client.readContract({
              address,
              abi: TOKEN_ABI,
              functionName: 'authorizationState',
              args: [signer(whose), nonce],
              ...there,
            });
          } catch (err) {
            if (!saidNothing(err) || (await this.client.getCode({ address, ...there })) !== undefined) throw err;
            // As of this block the contract isn't there yet, so it has taken nothing. On a new network, or with new savings, the final block is that old.
            return false;
          }
        };
        return (await Promise.all(this.keepers(room).map(by))).includes(true);
      }),
    );
    return new Set(numbers.flatMap((one, i) => (said[i] ? nameOf(one) : [])));
  }

  /**
   * What became of a number that is taken as of this block: looked for from there backwards, because it is nearly always in the first page. The node that
   * shows the event can be on another branch than the one that knew the number, and there it can have had another end. So its block has to lie under ours.
   */
  async fate({ to, ...numbered }: Payment, at: Block): Promise<Fate> {
    const { block, moved } = await this.tookIt(numbered, at);
    if (moved === null) return { is: 'stopped', block, instead: null };
    if (signer(numbered) !== numbered.wallet) {
      // Whoever holds the card can use up their own number with dollars of their own. Only what left this wallet for it is this payment.
      const its = await this.broughtBy(numbered.wallet, moved);
      if (its === null || lowerHex(moved.args.to) !== to) return { is: 'stopped', block, instead: null };
      return { is: 'moved', block, tx: lowerHex(moved.transactionHash), log: its.logIndex, units: moved.args.value };
    }
    const [got, units] = [lowerHex(moved.args.to), moved.args.value];
    // A wallet can sign the same number for somebody else. To the same one it is this payment, also with another amount than we were told: the token took
    // a signature for it.
    return got === to
      ? { is: 'moved', block, tx: lowerHex(moved.transactionHash), log: moved.logIndex, units }
      : { is: 'stopped', block, instead: { to: got, units } };
  }
  /** The same dollars out of the owner's wallet into the signer's, right before the token took the signer's number. */
  private async broughtBy(
    owner: Address,
    {
      args: { from, value },
      blockHash,
      transactionHash,
      logIndex,
    }: { args: { from: Address; value: bigint }; blockHash: Hex; transactionHash: Hex; logIndex: number },
  ) {
    const all = await this.client.getContractEvents({
      address: this.token,
      abi: TOKEN_ABI,
      eventName: 'Transfer',
      args: { from: owner, to: from },
      blockHash,
      strict: true,
    });
    return all.find((one) => one.transactionHash === transactionHash && one.logIndex === logIndex - 2 && one.args.value === value) ?? null;
  }
  /** What left with a number that is taken as of this block, to whomever, and when. */
  async wentWith(numbered: Numbered, at: Block): Promise<Went> {
    const { block, moved } = await this.tookIt(numbered, at);
    return { units: moved?.args.value ?? 0n, to: moved && lowerHex(moved.args.to), at: block.time };
  }
  /**
   * What a signed payment brought, to whom, and in which block. Null: as of this block it hasn't gone, or it was cancelled. `near`: the block where it is
   * looked for first.
   */
  async brought(
    { from, nonce, near }: { from: Address; nonce: Hex; near?: bigint | undefined },
    at: Block,
  ): Promise<{ to: Address; units: bigint; block: Block; viaCard?: Address; paidBy?: Address } | null> {
    const it = { room: 'get-paid', wallet: from, nonce } as const;
    if (!(await this.taken([it], at)).has(nameOf(it))) return null;
    const { block, moved } = await this.tookIt(it, at, near);
    if (!moved) return null;
    const to = lowerHex(moved.args.to);
    const units = moved.args.value;
    if (to !== lowerHex(payOnceAddress(this.token))) return { to, units, block };
    // A wallet card sends through the contract. Prove the second leg against the same
    // transaction and block before treating anybody as the seller who can give it back.
    const receipt = await this.client.getTransactionReceipt({ hash: moved.transactionHash });
    const start = receipt.logs.findIndex((log) => log.logIndex === moved.logIndex);
    if (start < 0 || receipt.blockHash !== block.hash) throw new Error('The receipt changed while checking the card payment.');
    const paid = walletCardReceipt(this.token, { from, nonce, units }, receipt.logs.slice(start));
    if (paid === null) return null;
    const its = { to: lowerHex(paid.seller), units, block, viaCard: to };
    if (paid.cardId === null) return its;
    // Somebody else can hold this card, and then the dollars were its owner's. The contract says whose it is, and that never changes.
    const { owner } = await this.client.readContract({
      address: this.cards,
      abi: MORE_CARDS_ABI,
      functionName: 'read',
      args: [paid.cardId],
      blockHash: at.hash,
      requireCanonical: true,
    });
    return { ...its, paidBy: lowerHex(owner) };
  }
  /** What one shared card may take out of its owner's wallet in any 24 hours as of this block, and whether it is over for good. Null: nobody has made it. */
  async cardAt(id: Hex, at: Block): Promise<{ readonly units: bigint | null; readonly over: boolean }> {
    const there = { address: this.cards, blockHash: at.hash, requireCanonical: true } as const;
    try {
      const { limit, over, version } = await this.client.readContract({ ...there, abi: MORE_CARDS_ABI, functionName: 'read', args: [id] });
      return { units: version === 0n ? null : limit, over };
    } catch (err) {
      // Nobody can have made one before that contract was there.
      if (saidNothing(err)) return { units: null, over: false };
      throw err;
    }
  }
  /** Everything that was paid with these cards after one block, up to the newest. */
  async paidWith(cards: readonly Hex[], after: bigint, { newest, final }: Head): Promise<CardPayment[]> {
    const all: CardPayment[] = [];
    for (let fromBlock = after + 1n; fromBlock <= newest.number; fromBlock += PAGE) {
      const last = fromBlock + PAGE - 1n;
      const logs = await this.client.getContractEvents({
        ...{ address: this.cards, abi: MORE_CARDS_ABI, eventName: 'Accepted', args: { cardId: [...cards] }, strict: true },
        ...{ fromBlock, toBlock: last < newest.number ? last : newest.number },
      });
      for (const { args, blockHash, blockNumber } of logs) {
        if (!(await this.under({ number: blockNumber, hash: blockHash }, newest)))
          throw new Error('the block that shows it isn’t on the branch that was asked about');
        const { time } = await this.block({ blockHash });
        const { cardId: card, paymentId: nonce, to, amount: units } = args;
        all.push({ card, nonce, to: lowerHex(to), units, at: time, sure: blockNumber <= final.number });
      }
    }
    return all;
  }
  /** `moved` null: it was cancelled. */
  private async tookIt({ room, nonce, ...whose }: Numbered, at: Block, near?: bigint) {
    const wallet = signer(whose);
    const ofIt = { address: this.keepers(room), abi: TOKEN_ABI, args: { authorizer: wallet, nonce }, strict: true } as const;
    let toBlock = at.number;
    const hint = near !== undefined && near <= at.number ? [{ fromBlock: near, toBlock: near }] : [];
    for (let page = 0; page < MOST_PAGES; page++) {
      const first = hint.pop();
      const range = first ?? { fromBlock: toBlock >= PAGE ? toBlock - PAGE + 1n : 0n, toBlock };
      const [used, cancelled] = await Promise.all([
        this.client.getContractEvents({ ...ofIt, ...range, eventName: 'AuthorizationUsed' }),
        this.client.getContractEvents({ ...ofIt, ...range, eventName: 'AuthorizationCanceled' }),
      ]);
      const log = used[0] ?? cancelled[0];
      if (log === undefined) {
        if (first !== undefined) continue;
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

  /**
   * What a contract sent back of one payment in these transactions, as of this block. It says so itself under the payment's own number, and the dollars have to
   * have moved right before that, in the same amount. One that isn't in a block of this branch brought nothing.
   */
  async sentBack({ from, to, number }: { from: Address; to: Address; number: Hex }, transactions: readonly Hex[], at: Block) {
    const all = await Promise.all(
      transactions.map(async (tx) => {
        const receipt = await this.client.getTransactionReceipt({ hash: tx }).catch((err: unknown) => {
          if (err instanceof TransactionReceiptNotFoundError) return null;
          throw err;
        });
        if (receipt === null || receipt.blockNumber > at.number) return [];
        if (!(await this.under({ number: receipt.blockNumber, hash: receipt.blockHash }, at))) return [];
        const moved = parseEventLogs({ abi: TOKEN_ABI, eventName: 'Transfer', logs: receipt.logs });
        const said = parseEventLogs({ abi: BACK_ABI, logs: receipt.logs, args: { id: number } }).filter(
          (one) => lowerHex(one.address) === from,
        );
        if (said.length === 0) return [];
        const block = await this.block({ blockHash: receipt.blockHash });
        return said.flatMap(({ logIndex, args: { amount: units } }) => {
          const its = moved.find((one) => one.logIndex === logIndex - 1);
          const isIt =
            its !== undefined &&
            lowerHex(its.address) === this.token &&
            lowerHex(its.args.from) === from &&
            lowerHex(its.args.to) === to &&
            its.args.value === units;
          return isIt ? [{ tx, log: its.logIndex, units, block }] : [];
        });
      }),
    );
    return all.flat();
  }
  /** The same where no contract kept the dollars: exactly so much came to this wallet from somebody else. */
  async paidBack({ to, units }: { to: Address; units: bigint }, transactions: readonly Hex[], at: Block) {
    const all = await Promise.all(
      transactions.map(async (tx) => {
        const receipt = await this.client.getTransactionReceipt({ hash: tx }).catch((err: unknown) => {
          if (err instanceof TransactionReceiptNotFoundError) return null;
          throw err;
        });
        if (receipt === null || receipt.status !== 'success' || receipt.blockNumber > at.number) return [];
        if (!(await this.under({ number: receipt.blockNumber, hash: receipt.blockHash }, at))) return [];
        const its = parseEventLogs({ abi: TOKEN_ABI, eventName: 'Transfer', logs: receipt.logs }).find(
          (one) =>
            lowerHex(one.address) === this.token &&
            lowerHex(one.args.to) === to &&
            lowerHex(one.args.from) !== to &&
            one.args.value === units,
        );
        return its === undefined ? [] : [{ tx, log: its.logIndex, units, block: await this.block({ blockHash: receipt.blockHash }) }];
      }),
    );
    return all.flat();
  }

  /** How many transactions of its own a wallet had sent, up to and with this block. */
  private sent = async (wallet: Address, hash: Hex): Promise<bigint> =>
    BigInt(await this.client.getTransactionCount({ address: wallet, blockHash: hash, requireCanonical: true }));
  /** Whether its transaction of this number is in a block, as of this one. */
  readonly hasSent = async ({ wallet, number }: { wallet: Address; number: bigint }, at: Block): Promise<boolean> =>
    (await this.sent(wallet, at.hash)) > number;
  /**
   * How many dollars a wallet paid to these in its transaction of this number, and when. `to` null: to anybody. Null: as of this block it has sent none under it yet. The very block where the count
   * goes past the number is looked for, and there both sides of it are proven by hash, so a node that is behind can't make it a zero.
   */
  async wentUnder(
    { wallet, number, to }: { wallet: Address; number: bigint; to: readonly string[] | null },
    after: bigint,
    at: Block,
  ): Promise<Went | null> {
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
    if ((await this.sent(wallet, block.parentHash)) > number) return { units: 0n, to: null, at: block.timestamp };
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
        // Into a place of their own nobody asked for it here, and it is still theirs.
        if (to !== null && !to.includes(lowerHex(one.args.to))) return 0n;
        const { from, nonce } = await this.client.getTransaction({ hash: one.transactionHash });
        return lowerHex(from) === wallet && BigInt(nonce) === number ? one.args.value : 0n;
      }),
    );
    return { units: its.reduce((a, b) => a + b, 0n), to: null, at: block.timestamp };
  }
}
