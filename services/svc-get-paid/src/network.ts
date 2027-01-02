import {
  BaseError,
  createPublicClient,
  createTestClient,
  createWalletClient,
  decodeFunctionData,
  defineChain,
  domainSeparator,
  encodeFunctionData,
  ExecutionRevertedError,
  getAddress,
  http,
  HttpRequestError,
  isAddressEqual,
  parseAbi,
  parseEther,
  parseEventLogs,
  TimeoutError,
  TransactionReceiptNotFoundError,
  verifyTypedData,
  zeroAddress,
  type Address,
  type Hex,
  type PrivateKeyAccount,
  type PublicClient,
} from 'viem';
import { hexOf, lowerHex } from '@intafaced/feature-kit';
import { MORE_CARDS_ABI, moreCardsAddress, payOnceAddress } from '@intafaced/personal-pay-vault';
import type { ToSign } from '@intafaced/get-paid-contract';
import type { Settings } from './env.js';
import type { Header } from './line.js';
import { walletCardReceipt } from './wallet-card-receipt.js';
import { DECIMALS } from './money.js';

export const TOKEN_ABI = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event AuthorizationUsed(address indexed authorizer, bytes32 indexed nonce)',
  'event AuthorizationCanceled(address indexed authorizer, bytes32 indexed nonce)',
  'function name() view returns (string)',
  'function version() view returns (string)',
  'function decimals() view returns (uint8)',
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  'function balanceOf(address account) view returns (uint256)',
  'function authorizationState(address authorizer, bytes32 nonce) view returns (bool)',
  'function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, bytes signature)',
  'function cancelAuthorization(address authorizer, bytes32 nonce, bytes signature)',
]);
/** External: ERC-4626, https://eips.ethereum.org/EIPS/eip-4626: what a savings pool writes down whenever it lets dollars out. */
const SAVINGS = parseAbi([
  'event Withdraw(address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares)',
]);
/** About what the token needs for one payment. */
export const FEE_GAS = 100_000n;
const DOMAIN_TYPES = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];

type TypedData = ToSign['typedData'];
export interface TokenDomain {
  readonly name: string;
  readonly version: string;
  readonly chainId: number;
  readonly verifyingContract: Address;
}
export interface Terms {
  readonly walletCard?: boolean;
  readonly from: Address;
  readonly to: Address;
  readonly units: bigint;
  /** What the same number was signed for before. */
  readonly was?: readonly bigint[];
  readonly validAfter: bigint;
  readonly validBefore: bigint;
  readonly nonce: Hex;
}
/** The newest block, and the newest one that nothing can take back. Times are the network's own, in seconds. */
export interface Head {
  readonly block: bigint;
  readonly hash: Hex;
  readonly time: bigint;
  readonly final: Header & { readonly time: bigint };
}
export interface Trace {
  readonly tx: Hex;
  readonly block: bigint;
  readonly blockHash: Hex;
}
const traceOf = (log: { transactionHash: Hex; blockNumber: bigint; blockHash: Hex }): Trace => ({
  tx: log.transactionHash,
  block: log.blockNumber,
  blockHash: log.blockHash,
});

const MINT = parseAbi(['function mint(address to, uint256 amount)']);
const PAGE = 5_000n;
const MOST_PAGES = 400;
/** Looks for something that the newest block says is there, from the newest blocks backwards: it is nearly always in the first page. */
async function back<T>(head: Head, look: (range: { fromBlock: bigint; toBlock: bigint }) => Promise<T | undefined>): Promise<T> {
  let toBlock = head.block;
  for (let page = 0; page < MOST_PAGES; page++) {
    const fromBlock = toBlock >= PAGE ? toBlock - PAGE + 1n : 0n;
    const found = await look({ fromBlock, toBlock });
    if (found !== undefined) return found;
    if (fromBlock === 0n) break;
    toBlock = fromBlock - 1n;
  }
  throw new Error('the network says it happened, and the block that shows it can’t be found');
}

/** How long the node has for an answer, how often it is asked again, and whether questions of the same moment go in one request. They share its silence then. */
interface Asking {
  readonly timeout?: number;
  readonly retryCount?: number;
  readonly together?: boolean;
}
const clientOf = (at: Settings['network'], { timeout = 10_000, retryCount = 1, together = true }: Asking = {}): PublicClient =>
  createPublicClient({
    chain: defineChain({
      id: at.chainId,
      name: at.name,
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrls: { default: { http: [at.node] } },
    }),
    transport: http(at.node, { timeout, retryCount, ...(together && { batch: { batchSize: 100 } }) }),
    cacheTime: 0,
  });
/** The request as a whole got nothing. That can lie at any question in it, so the next time each is asked alone. One that asks too often isn't helped by more. */
export const saidNothing = (err: unknown): boolean =>
  err instanceof BaseError && err.walk((e) => e instanceof TimeoutError || (e instanceof HttpRequestError && e.status !== 429)) !== null;

/** Everything we ask the network, and everything people sign for it. */
export class Network {
  private constructor(
    readonly client: PublicClient,
    readonly at: Settings['network'],
    readonly domain: TokenDomain,
  ) {
    this.blocks = clientOf(at);
  }
  /** The blocks are asked for by themselves: whatever else the node has no answer to, we see where the network stands. */
  private readonly blocks: PublicClient;
  /** The same network, asked another way. */
  readonly asking = (how: Asking): Network => new Network(clientOf(this.at, how), this.at, this.domain);

  /** Refuses a node of another network, and a token that wouldn't understand what we let people sign. */
  static async open(at: Settings['network']): Promise<Network> {
    const client = clientOf(at);
    const token = { address: at.token, abi: TOKEN_ABI } as const;
    const [chainId, name, version, decimals, separator] = await Promise.all([
      client.getChainId(),
      client.readContract({ ...token, functionName: 'name' }),
      client.readContract({ ...token, functionName: 'version' }),
      client.readContract({ ...token, functionName: 'decimals' }),
      client.readContract({ ...token, functionName: 'DOMAIN_SEPARATOR' }),
      client.readContract({ ...token, functionName: 'authorizationState', args: [at.token, `0x${'0'.repeat(64)}`] }),
    ]).catch((cause: unknown) => {
      throw new Error('get_paid.token_refused: these dollars don’t take signed payments, or the node doesn’t answer', { cause });
    });
    if (chainId !== at.chainId) throw new Error(`get_paid.other_network: the node is of network ${chainId}, not of ${at.chainId}`);
    if (decimals !== DECIMALS) throw new Error('get_paid.token_refused: these dollars don’t have six decimals');
    const domain = { name, version, chainId, verifyingContract: getAddress(at.token) };
    if (domainSeparator({ domain }) !== separator)
      throw new Error('get_paid.token_refused: the token doesn’t check signatures the way it says');
    return new Network(client, at, domain);
  }

  /** Only on a practice network: dollars that are worth nothing, from an account that this start made for it. */
  async mint(giver: PrivateKeyAccount, to: Address, units: bigint): Promise<void> {
    const wallet = createWalletClient({ account: giver, chain: this.client.chain, transport: http(this.at.node) });
    const hash = await wallet.writeContract({ address: this.at.token, abi: MINT, functionName: 'mint', args: [to, units], chain: null });
    await this.client.waitForTransactionReceipt({ hash, pollingInterval: 100, timeout: 15_000 });
  }
  /** Nobody makes a block there while nothing happens, and time stands still with them. */
  async makeBlock(): Promise<void> {
    await createTestClient({ mode: 'anvil', chain: this.client.chain, transport: http(this.at.node) }).mine({ blocks: 1 });
  }
  /** Also only there: coins for the network's fee, sent like any other payment. So they add to what lies there, and the network's own record shows who sent them. */
  async give(giver: PrivateKeyAccount, to: Address, value: bigint): Promise<void> {
    const wallet = createWalletClient({ account: giver, chain: this.client.chain, transport: http(this.at.node) });
    const hash = await wallet.sendTransaction({ to, value, chain: null });
    await this.client.waitForTransactionReceipt({ hash, pollingInterval: 100, timeout: 15_000 });
  }
  /**
   * On a practice network of ours the coins for its fees come from the network itself. Refused by any other node. It writes over what lies there, so it
   * takes the key of an account of ours and never an address: a seller's own wallet once had 100 ETH after a refund of $9.80 (the beta, 1 Jan 2027).
   */
  async practise({ address: relayer }: PrivateKeyAccount): Promise<void> {
    const version = await this.client.request({ method: 'web3_clientVersion' });
    if (!/^anvil\//i.test(version)) throw new Error('get_paid.practice_refused: that node is no practice network');
    const anvil = createTestClient({ mode: 'anvil', chain: this.client.chain, transport: http(this.at.node) });
    if ((await this.client.getBalance({ address: relayer })) < parseEther('10'))
      await anvil.setBalance({ address: relayer, value: parseEther('100') });
  }

  async head(): Promise<Head> {
    const [newest, final] = await Promise.all([
      this.blocks.getBlock({ blockTag: 'latest' }),
      this.blocks.getBlock({ blockTag: 'finalized' }),
    ]);
    // Read the named block again, independently of the moving 'latest' tag.
    const same = await this.blocks.getBlock({ blockHash: newest.hash });
    if (same.number !== newest.number || same.hash !== newest.hash || same.timestamp !== newest.timestamp)
      throw new Error('the network gave two answers for the same block');
    if (final.number > newest.number || final.timestamp > newest.timestamp) throw new Error('the final block is ahead of the latest');
    const { number, hash, parentHash, timestamp } = final;
    return { block: newest.number, hash: newest.hash, time: newest.timestamp, final: { number, hash, parentHash, time: timestamp } };
  }
  /** These blocks and all between them, in their order. */
  readonly headers = (from: bigint, to: bigint): Promise<Header[]> =>
    Promise.all(Array.from({ length: Number(to - from) + 1 }, (_, i) => this.blocks.getBlock({ blockNumber: from + BigInt(i) })));
  /** The newest block that the network has at this moment. */
  async newest(): Promise<{ readonly block: bigint; readonly hash: Hex }> {
    const { number, hash } = await this.client.getBlock({ blockTag: 'latest' });
    return { block: number, hash };
  }
  balance(of: Address, blockHash?: Hex): Promise<bigint> {
    const asked = { address: this.at.token, abi: TOKEN_ABI, functionName: 'balanceOf', args: [of] } as const;
    return this.client.readContract(blockHash === undefined ? asked : { ...asked, blockHash });
  }

  /**
   * Every transfer of these dollars to one of these wallets, whoever sent it and however. What was made out of nothing is nobody's payment. `log`: which one
   * of its transaction's payments to that wallet. That stays the same when the transaction lands in another block, and its place in the block doesn't.
   */
  async arrived(to: readonly Address[], range: { fromBlock: bigint; toBlock: bigint }) {
    if (to.length === 0) return [];
    const ofIt = { address: this.at.token, abi: TOKEN_ABI, eventName: 'Transfer', args: { to: [...to] }, strict: true } as const;
    const before = new Map<string, number>();
    return (await this.client.getContractEvents({ ...ofIt, ...range }))
      .sort((a, b) => Number(a.blockNumber - b.blockNumber) || a.logIndex - b.logIndex)
      .flatMap((log) => {
        const [from, at] = [lowerHex(log.args.from), lowerHex(log.args.to)];
        const key = `${log.transactionHash} ${at}`;
        const n = before.get(key) ?? 0;
        before.set(key, n + 1);
        return log.args.value === 0n || from === at || from === zeroAddress
          ? []
          : [{ ...traceOf(log), log: n, from, to: at, units: log.args.value }];
      });
  }
  /** Who sent this transaction, and whether `from` is a savings pool that let dollars out in it. Null: this network has no such transaction. */
  async originOf(tx: Hex, from: Address): Promise<{ readonly by: Address; readonly outOfSavings: boolean } | null> {
    const receipt = await this.client.getTransactionReceipt({ hash: tx }).catch((err: unknown) => {
      if (err instanceof TransactionReceiptNotFoundError) return null;
      throw err;
    });
    if (receipt === null) return null;
    const out = parseEventLogs({ abi: SAVINGS, eventName: 'Withdraw', logs: receipt.logs, strict: true });
    return { by: lowerHex(receipt.from), outOfSavings: out.some((l) => isAddressEqual(l.address, from)) };
  }
  timeOf = async (blockHash: Hex): Promise<bigint> => (await this.client.getBlock({ blockHash })).timestamp;
  /** Where that transfer stands now. Null: this network has no such transaction any more. */
  async transferAt(
    tx: Hex,
    { from, to, units }: { readonly from: Address; readonly to: Address; readonly units: bigint },
  ): Promise<(Trace & { readonly time: bigint }) | null> {
    const receipt = await this.client.getTransactionReceipt({ hash: tx }).catch((err: unknown) => {
      if (err instanceof TransactionReceiptNotFoundError) return null;
      throw err;
    });
    if (receipt === null) return null;
    const there = parseEventLogs({ abi: TOKEN_ABI, eventName: 'Transfer', logs: receipt.logs, strict: true }).some(
      (l) =>
        isAddressEqual(l.address, this.at.token) &&
        isAddressEqual(l.args.from, from) &&
        isAddressEqual(l.args.to, to) &&
        l.args.value === units,
    );
    return there ? { tx, block: receipt.blockNumber, blockHash: receipt.blockHash, time: await this.timeOf(receipt.blockHash) } : null;
  }

  private readonly known = new Map<Address, { readonly block: Hex; readonly has: Promise<bigint> }>();
  /** What a wallet has in this very block. Asked once for each block, however many look at it. A node that doesn't know the block refuses. */
  balanceAt(of: Address, block: Hex): Promise<bigint> {
    const known = this.known.get(of);
    if (known?.block === block) return known.has;
    if (this.known.size > 5_000) this.known.clear();
    const has = this.balance(of, block);
    this.known.set(of, { block, has });
    has.catch(() => this.known.delete(of));
    return has;
  }

  /** Whether nobody had used it up to this very block. A node that doesn't know the block refuses. */
  async isUnused({ from, nonce }: Pick<Terms, 'from' | 'nonce'>, blockHash: Hex): Promise<boolean> {
    const asked = { address: this.at.token, abi: TOKEN_ABI, functionName: 'authorizationState', args: [from, nonce] } as const;
    return !(await this.client.readContract({ ...asked, blockHash }));
  }
  /** Who used the number of a signed payment up, and how. `null`: nobody. */
  private async usedAt({ from, nonce }: Pick<Terms, 'from' | 'nonce'>, head: Head) {
    const { client, at } = this;
    const args: readonly [Address, Hex] = [from, nonce];
    const asked = { address: at.token, abi: TOKEN_ABI, functionName: 'authorizationState', args, blockNumber: head.block } as const;
    if (!(await client.readContract(asked))) return null;
    const ofIt = { address: at.token, abi: TOKEN_ABI, args: { authorizer: from, nonce }, strict: true } as const;
    return back(head, async (range) => {
      const [used, cancelled] = await Promise.all([
        client.getContractEvents({ ...ofIt, ...range, eventName: 'AuthorizationUsed' }),
        client.getContractEvents({ ...ofIt, ...range, eventName: 'AuthorizationCanceled' }),
      ]);
      return used[0] ?? cancelled[0];
    });
  }
  /**
   * What the token says about one signed payment, at this block. `stopped`: its number is used up and this money didn't move by it, because it was
   * cancelled or spent on something else. `null`: nobody has used it, so it can still be taken in its time.
   */
  async paymentAt(
    terms: Terms,
    head: Head,
  ): Promise<{
    readonly is: 'paid' | 'stopped';
    readonly units: bigint | null;
    readonly time: bigint;
    readonly trace: Trace;
    /** Whose dollars it was, where whoever signed only holds the card. */
    readonly owner?: Address | null;
  } | null> {
    const { client, at } = this;
    const log = await this.usedAt(terms, head);
    if (log === null) return null;
    const trace = traceOf(log);
    const { timestamp: time } = await client.getBlock({ blockHash: log.blockHash });
    if (log.eventName === 'AuthorizationCanceled') return { is: 'stopped', units: null, time, trace };
    // A wallet can sign the same number for another amount or somebody else. Only a payment that we asked for counts as paid.
    // The whole transaction from one answer: a node that doesn't know this block mustn't make it look as if no money had moved.
    const { blockHash, logs } = await client.getTransactionReceipt({ hash: log.transactionHash });
    const used = logs.findIndex((l) => l.logIndex === log.logIndex);
    if (blockHash !== log.blockHash || used === -1) throw new Error('two nodes say different things about a payment');
    const [moved] = parseEventLogs({ abi: TOKEN_ABI, eventName: 'Transfer', logs: logs.slice(used + 1, used + 2), strict: true });
    // The token writes the two in one go, so a node that shows only the first hasn't got everything yet. That says nothing about where the money went.
    if (
      moved === undefined ||
      moved.logIndex !== log.logIndex + 1 ||
      !isAddressEqual(moved.address, at.token) ||
      !isAddressEqual(moved.args.from, terms.from)
    )
      throw new Error('the token has taken the number, and the transfer that belongs to it isn’t shown');
    if (terms.walletCard) {
      const paid = walletCardReceipt(at.token, terms, logs.slice(used + 1));
      if (paid === null) return { is: 'stopped', units: null, time, trace };
      return { is: 'paid', units: moved.args.value, time, trace, owner: await this.ownerOf(paid.cardId, terms.from, blockHash) };
    }
    const paid = isAddressEqual(moved.args.to, terms.to) && [terms.units, ...(terms.was ?? [])].includes(moved.args.value);
    return { is: paid ? 'paid' : 'stopped', units: paid ? moved.args.value : null, time, trace };
  }

  /** Somebody else can hold a card, and then the dollars were its owner's. Its contract says whose it is, and that never changes. */
  private async ownerOf(card: Hex | null, signer: Address, blockHash: Hex): Promise<Address | null> {
    if (card === null) return null;
    const { owner } = await this.client.readContract({
      address: moreCardsAddress(payOnceAddress(this.at.token)),
      abi: MORE_CARDS_ABI,
      functionName: 'read',
      args: [card],
      blockHash,
      requireCanonical: true,
    });
    return isAddressEqual(owner, signer) ? null : lowerHex(owner);
  }

  readonly payData = (t: Terms): TypedData => ({
    domain: { ...this.domain },
    types: {
      EIP712Domain: DOMAIN_TYPES,
      TransferWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'TransferWithAuthorization',
    message: {
      from: getAddress(t.from),
      to: getAddress(t.to),
      value: t.units.toString(),
      validAfter: t.validAfter.toString(),
      validBefore: t.validBefore.toString(),
      nonce: t.nonce,
    },
  });
  readonly stopData = (t: Pick<Terms, 'from' | 'nonce'>): TypedData => ({
    domain: { ...this.domain },
    types: {
      EIP712Domain: DOMAIN_TYPES,
      CancelAuthorization: [
        { name: 'authorizer', type: 'address' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'CancelAuthorization',
    message: { authorizer: getAddress(t.from), nonce: t.nonce },
  });
  readonly payCall = (t: Terms, signature: Hex): Hex =>
    encodeFunctionData({
      abi: TOKEN_ABI,
      functionName: 'transferWithAuthorization',
      args: [t.from, t.to, t.units, t.validAfter, t.validBefore, t.nonce, signature],
    });
  /** Only on a practice network: one question of a wallet, as it asks it. */
  readonly raw = (method: string, params: readonly unknown[]): Promise<unknown> => this.client.transport.request({ method, params });
  readonly isPayCall = (data: Hex): boolean => {
    try {
      return decodeFunctionData({ abi: TOKEN_ABI, data }).functionName === 'transferWithAuthorization';
    } catch {
      return false;
    }
  };
  /** Whether the token would take it from this wallet right now, tried without sending anything. */
  async passes(from: Address, data: Hex): Promise<boolean> {
    try {
      await this.client.call({ account: from, to: this.at.token, data });
      return true;
    } catch (err) {
      if (err instanceof BaseError && err.walk((e) => e instanceof ExecutionRevertedError) !== null) return false;
      throw err;
    }
  }
  readonly stopCall = (t: Pick<Terms, 'from' | 'nonce'>, signature: Hex): Hex =>
    encodeFunctionData({ abi: TOKEN_ABI, functionName: 'cancelAuthorization', args: [t.from, t.nonce, signature] });
}

/** Whether this wallet signed exactly this. Only a plain key counts: what a contract says can change, and what we have to be sure of can't. */
export async function signedBy(who: Address, data: TypedData, signature: Hex): Promise<boolean> {
  const { EIP712Domain: _, ...types } = data.types;
  try {
    return await verifyTypedData({
      address: who,
      domain: { ...data.domain, verifyingContract: hexOf(data.domain.verifyingContract) },
      types,
      primaryType: data.primaryType,
      message: data.message,
      signature,
    });
  } catch {
    return false;
  }
}
