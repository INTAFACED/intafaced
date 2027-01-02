import {
  LONGEST_LINK,
  DEPLOYER,
  LINK_VAULT_ABI,
  linkId,
  PAY_ONCE_ABI,
  PRACTICE_HOUSE,
  payOnceAddress,
  payOnceDeployment,
  payTogetherAddress,
  payTogetherDeployment,
  walletCardAddress,
  moreCardsAddress,
  isNewest,
  putNewest,
  vaultAddress,
  vaultDeployment,
  type LinkTerms,
  type TokenDomain,
  type TypedData,
} from '@intafaced/personal-pay-vault';
import { Blocks, lowerHex } from '@intafaced/feature-kit';
import {
  createPublicClient,
  createTestClient,
  defineChain,
  domainSeparator,
  encodeFunctionData,
  getAddress,
  http,
  parseAbi,
  parseEther,
  parseEventLogs,
  TransactionReceiptNotFoundError,
  verifyTypedData,
  type Address,
  type Hex,
  type PrivateKeyAccount,
  type PublicClient,
} from 'viem';
import type { Settings } from './env.js';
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
/** What a pool says of its shares (ERC-20 with ERC-2612). */
const SHARES_ABI = parseAbi([
  'function allowance(address owner, address spender) view returns (uint256)',
  'function nonces(address owner) view returns (uint256)',
]);
/** An allowance of ours is never used up: it is this or none. */
const ENOUGH = 2n ** 255n;
const DOMAIN_TYPES = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];

export interface Terms {
  readonly from: Address;
  readonly to: Address;
  readonly units: bigint;
  readonly validAfter: bigint;
  readonly validBefore: bigint;
  readonly nonce: Hex;
}
/** The newest block, and the newest one that nothing can take back. Times are the network's own, in seconds. */
export interface Head {
  readonly block: bigint;
  readonly hash: Hex;
  readonly time: bigint;
  readonly finalBlock: bigint;
  readonly finalHash: Hex;
  readonly finalTime: bigint;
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
/**
 * What lies at an ordinary wallet after MetaMask's own "smart account activation" (EIP-7702): a pointer to MetaMask's one contract for it. USDC asks that
 * contract about a signature, and it says yes to the wallet's own key and to nothing else: tried on Base Sepolia against the real USDC on 2 January 2027.
 * A wallet lent to any other code stays a contract to us.
 */
const METAMASK_ACTIVATED = '0xef010063c0c19a282a1b52b07dd5a65b58948a07dae32b';
const SPEND_STATES = ['none', 'held', 'paid', 'returned'] as const;
const LINK_STATES = ['none', 'open', 'collected', 'returned'] as const;

export const PAGE = 5_000n;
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

/** Everything we ask the network, and everything people sign for it. */
export class Network {
  readonly vault: Address;
  /** Our contract for payments to a partner. Where nobody said whom our part belongs to, it is never there: `spendsThere`. */
  readonly pay: Address;
  readonly card: Address;
  /** Puts a payment in with a part of it out of savings. */
  readonly together: Address;
  /** For one purchase, and shared. */
  readonly moreCards: Address;
  private readonly blocks = new Blocks({
    byNumber: (blockNumber) => this.client.getBlock({ blockNumber }),
    byHash: (blockHash) => this.client.getBlock({ blockHash }),
  });
  private constructor(
    readonly client: PublicClient,
    readonly at: Settings['network'],
    readonly domain: TokenDomain,
  ) {
    this.vault = vaultAddress(at.token, LONGEST_LINK);
    this.pay = payOnceAddress(at.token, at.house ?? undefined);
    this.card = walletCardAddress(this.pay);
    this.together = lowerHex(payTogetherAddress(this.pay));
    this.moreCards = moreCardsAddress(this.pay);
  }

  /** Refuses a node of another network, and a token that wouldn't understand what we let people sign. */
  static async open(at: Settings['network']): Promise<Network> {
    const chain = defineChain({
      id: at.chainId,
      name: at.name,
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrls: { default: { http: [at.node] } },
    });
    const client: PublicClient = createPublicClient({
      chain,
      transport: http(at.node, { timeout: 10_000, retryCount: 1, batch: { batchSize: 100 } }),
      cacheTime: 0,
    });
    const token = { address: at.token, abi: TOKEN_ABI } as const;
    const [chainId, name, version, decimals, separator] = await Promise.all([
      client.getChainId(),
      client.readContract({ ...token, functionName: 'name' }),
      client.readContract({ ...token, functionName: 'version' }),
      client.readContract({ ...token, functionName: 'decimals' }),
      client.readContract({ ...token, functionName: 'DOMAIN_SEPARATOR' }),
      client.readContract({ ...token, functionName: 'authorizationState', args: [at.token, `0x${'0'.repeat(64)}`] }),
    ]).catch((cause: unknown) => {
      throw new Error('personal_pay.token_refused: these dollars don’t take signed payments, or the node doesn’t answer', { cause });
    });
    if (chainId !== at.chainId) throw new Error(`personal_pay.other_network: the node is of network ${chainId}, not of ${at.chainId}`);
    if (decimals !== DECIMALS) throw new Error('personal_pay.token_refused: these dollars don’t have six decimals');
    const domain = { name, version, chainId, verifyingContract: getAddress(at.token) };
    if (domainSeparator({ domain }) !== separator)
      throw new Error('personal_pay.token_refused: the token doesn’t check signatures the way it says');
    return new Network(client, at, domain);
  }

  /** Our contracts, and what makes each. Only the one address that proves how it was made counts. */
  readonly contracts = (
    together = false,
  ): readonly { readonly at: Address; readonly making: { readonly to: Address; readonly data: Hex } }[] => [
    { at: this.vault, making: { to: DEPLOYER, data: vaultDeployment(this.at.token, LONGEST_LINK) } },
    ...(this.at.house === null
      ? []
      : [
          { at: this.pay, making: { to: DEPLOYER, data: payOnceDeployment(this.at.token, this.at.house) } },
          ...(together ? [{ at: this.together, making: { to: DEPLOYER, data: payTogetherDeployment(this.pay) } }] : []),
        ]),
  ];
  /** Only a practice network has cards, and always the newest contract for them. */
  hasCards = (which: 'card' | 'moreCards'): Promise<boolean> => isNewest(this.client, this.pay, which);
  putCards = (which: 'card' | 'moreCards'): Promise<void> => putNewest(this.client, this.pay, which);
  spendsThere = async (): Promise<boolean> => this.at.house !== null && (await this.isThere(this.pay));
  async isThere(address: Address): Promise<boolean> {
    return ((await this.client.getCode({ address })) ?? '0x') !== '0x';
  }
  /** What such a wallet signs isn't the word of one key. An ordinary MetaMask after its "smart account activation" still signs with its key, so it is none. */
  async isContract(address: Address): Promise<boolean> {
    const code = (await this.client.getCode({ address })) ?? '0x';
    return code !== '0x' && code.toLowerCase() !== METAMASK_ACTIVATED;
  }

  /** On a practice network of ours the coins for its fees come from the network itself. Refused by any other node. It takes a key of ours, never an address. */
  async practise({ address: relayer }: PrivateKeyAccount): Promise<void> {
    const version = await this.client.request({ method: 'web3_clientVersion' });
    if (!/^anvil\//i.test(version)) throw new Error('personal_pay.practice_refused: that node is no practice network');
    const anvil = createTestClient({ mode: 'anvil', chain: this.client.chain, transport: http(this.at.node) });
    if ((await this.client.getBalance({ address: relayer })) < parseEther('10'))
      await anvil.setBalance({ address: relayer, value: parseEther('100') });
  }

  async head(): Promise<Head> {
    const [newest, final] = await Promise.all([
      this.client.getBlock({ blockTag: 'latest' }),
      this.client.getBlock({ blockTag: 'finalized' }),
    ]);
    return {
      block: newest.number,
      hash: newest.hash,
      time: newest.timestamp,
      finalBlock: final.number,
      finalHash: final.hash,
      finalTime: final.timestamp,
    };
  }
  /** What a wallet has, and at which block. */
  async purse(of: Address): Promise<{ readonly has: bigint; readonly block: bigint; readonly hash: Hex }> {
    const { number: block, hash } = await this.client.getBlock({ blockTag: 'latest' });
    return { has: await this.balance(of, hash), block, hash };
  }
  /** The number of the permit by which our contract may take shares of theirs in this pool. Null: it may already. */
  async sharesNonce(pool: Address, of: Address): Promise<bigint | null> {
    const at = { address: pool, abi: SHARES_ABI } as const;
    const [allowed, nonce] = await Promise.all([
      this.client.readContract({ ...at, functionName: 'allowance', args: [of, this.together] }),
      this.client.readContract({ ...at, functionName: 'nonces', args: [of] }),
    ]);
    return allowed >= ENOUGH ? null : nonce;
  }
  balance(of: Address, blockHash?: Hex): Promise<bigint> {
    const asked = { address: this.at.token, abi: TOKEN_ABI, functionName: 'balanceOf', args: [of] } as const;
    return this.client.readContract(blockHash === undefined ? asked : { ...asked, blockHash });
  }

  /**
   * Whether nothing can take this block back: it lies under the newest one that is final. Its height alone doesn't say that, because each question can be
   * answered by another node, and one that is behind can still show a block that is gone.
   */
  async isFinal({ block, blockHash }: Trace, { finalBlock, finalHash }: Head): Promise<boolean> {
    return block <= finalBlock && (await this.blocks.under({ number: block, hash: blockHash }, { number: finalBlock, hash: finalHash }));
  }
  /** Whether nobody had used this number up to that very block. A node that doesn't have the block can't say. */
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
  async paymentAt(terms: Terms, head: Head): Promise<{ readonly is: 'paid' | 'stopped'; readonly trace: Trace } | null> {
    const { client, at } = this;
    const log = await this.usedAt(terms, head);
    if (log === null) return null;
    const trace = traceOf(log);
    if (log.eventName === 'AuthorizationCanceled') return { is: 'stopped', trace };
    // A wallet can sign the same number for another amount or somebody else. Only the exact payment counts as paid.
    const moved = await client.getContractEvents({
      address: at.token,
      abi: TOKEN_ABI,
      eventName: 'Transfer',
      args: { from: terms.from },
      blockHash: log.blockHash,
      strict: true,
    });
    const next = moved.find((m) => m.transactionHash === log.transactionHash && m.logIndex === log.logIndex + 1);
    // The token writes the two in one go, so a node that shows only the first hasn't got everything yet. That says nothing about where the money went.
    if (next === undefined) throw new Error('the token has taken the number, and the transfer that belongs to it isn’t shown');
    return { is: lowerHex(next.args.to) === terms.to && next.args.value === terms.units ? 'paid' : 'stopped', trace };
  }

  /** Whether this transaction brought exactly so much to this wallet, from somebody else. `null`: no, or not by this block. */
  async cameIn(tx: Hex, { to, units }: { to: Address; units: bigint }, head: Head): Promise<Trace | null> {
    const receipt = await this.client.getTransactionReceipt({ hash: tx }).catch((err: unknown) => {
      if (err instanceof TransactionReceiptNotFoundError) return null;
      throw err;
    });
    if (receipt === null || receipt.status !== 'success' || receipt.blockNumber > head.block) return null;
    const moved = parseEventLogs({ abi: TOKEN_ABI, eventName: 'Transfer', logs: receipt.logs }).some(
      (one) =>
        lowerHex(one.address) === this.at.token &&
        lowerHex(one.args.to) === to &&
        lowerHex(one.args.from) !== to &&
        one.args.value === units,
    );
    return moved ? { tx, block: receipt.blockNumber, blockHash: receipt.blockHash } : null;
  }

  async linkAt(
    { sender, id }: { sender: Address; id: Hex },
    head: Head,
  ): Promise<{ is: (typeof LINK_STATES)[number]; to: Address | null; trace: Trace | null }> {
    const vault = { address: this.vault, abi: LINK_VAULT_ABI } as const;
    const [, , state] = await this.client.readContract({ ...vault, functionName: 'links', args: [id], blockNumber: head.block });
    const is = LINK_STATES[state] ?? 'none';
    if (is === 'none') {
      // Its number taken away: the money is in its wallet, and can't go in any more.
      const log = await this.usedAt({ from: sender, nonce: id }, head);
      return log?.eventName === 'AuthorizationCanceled' ? { is: 'returned', to: null, trace: traceOf(log) } : { is, to: null, trace: null };
    }
    const eventName = is === 'open' ? 'Opened' : is === 'collected' ? 'Claimed' : 'Returned';
    const log = await back(head, async (range) => {
      const [found] = await this.client.getContractEvents({ ...vault, ...range, args: { id }, strict: true, eventName });
      return found;
    });
    const to = log.eventName === 'Claimed' ? lowerHex(log.args.to) : null;
    return { is, to, trace: traceOf(log) };
  }

  /** Where the dollars of a payment to a partner are, as our contract says it at this block. */
  async spendAt(
    { payer, id }: { payer: Address; id: Hex },
    head: Head,
  ): Promise<{ is: 'held' | 'paid' | 'returned'; trace: Trace } | null> {
    const pay = { address: this.pay, abi: PAY_ONCE_ABI } as const;
    const [, , state] = await this.client.readContract({ ...pay, functionName: 'payments', args: [id], blockNumber: head.block });
    const is = SPEND_STATES[state] ?? 'none';
    if (is === 'none') {
      // Its number taken away: it can't go in any more, and nothing left.
      const log = await this.usedAt({ from: payer, nonce: id }, head);
      return log === null ? null : { is: 'returned', trace: traceOf(log) };
    }
    const eventName = is === 'held' ? 'Held' : is === 'paid' ? 'Paid' : 'Returned';
    const log = await back(head, async (range) => {
      const [found] = await this.client.getContractEvents({ ...pay, ...range, args: { id }, strict: true, eventName });
      return found;
    });
    return { is, trace: traceOf(log) };
  }
  /** What its partner looks at before they pay: whether the dollars wait in our contract at the newest block. */
  async isHeld(id: Hex): Promise<boolean> {
    const [, , state] = await this.client.readContract({ address: this.pay, abi: PAY_ONCE_ABI, functionName: 'payments', args: [id] });
    return SPEND_STATES[state] === 'held';
  }
  /**
   * Whether this refund has arrived. Only our contract's own word in that transaction counts: whoever has the partner's key can use the number up at the token
   * for something else. `null`: nobody has used it, so it can still come.
   */
  async refundAt(
    { partner, number, id, back: units, before }: { partner: Address; number: Hex; id: Hex; back: bigint; before: bigint },
    head: Head,
  ): Promise<{ arrived: boolean; trace: Trace } | null> {
    const log = await this.usedAt({ from: partner, nonce: number }, head);
    if (log === null) return null;
    const trace = traceOf(log);
    if (log.eventName === 'AuthorizationCanceled') return { arrived: false, trace };
    // The receipt has all that the transaction wrote, or isn't there. A list of events can be short of some.
    const { blockHash, logs } = await this.client.getTransactionReceipt({ hash: log.transactionHash });
    if (blockHash !== log.blockHash) throw new Error('the refund has moved to another block');
    const said = parseEventLogs({ abi: PAY_ONCE_ABI, eventName: 'Refunded', logs, args: { id } });
    const arrived = said.some(
      (one) => lowerHex(one.address) === lowerHex(this.pay) && one.args.amount === units && one.args.refunded === before + units,
    );
    return { arrived, trace };
  }
  /** How much of a payment has come back, by the newest block or by this one, as our contract says it. The number of the next refund follows from it. */
  async refundedOf(id: Hex, blockNumber?: bigint): Promise<bigint> {
    const pay = { address: this.pay, abi: PAY_ONCE_ABI } as const;
    const [, , , , , , , refunded] = await this.client.readContract({
      ...pay,
      functionName: 'payments',
      args: [id],
      ...(blockNumber !== undefined && { blockNumber }),
    });
    return refunded;
  }
  /** Every refund that our contract made in these blocks, whoever handed it in. */
  async refundsIn(range: { fromBlock: bigint; toBlock: bigint }) {
    const logs = await this.client.getContractEvents({
      address: this.pay,
      abi: PAY_ONCE_ABI,
      eventName: 'Refunded',
      ...range,
      strict: true,
    });
    return logs.map((log) => ({
      id: log.args.id,
      back: log.args.amount,
      before: log.args.refunded - log.args.amount,
      trace: traceOf(log),
    }));
  }

  readonly linkIdOf = (t: LinkTerms): Hex => linkId({ chainId: this.at.chainId, vault: this.vault }, t);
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
  readonly stopCall = (t: Pick<Terms, 'from' | 'nonce'>, signature: Hex): Hex =>
    encodeFunctionData({ abi: TOKEN_ABI, functionName: 'cancelAuthorization', args: [t.from, t.nonce, signature] });
}

/** Whether this wallet signed exactly this. The app's wallets are plain keys, so nobody has to be asked. */
export async function signedBy(who: Address, data: TypedData, signature: Hex): Promise<boolean> {
  const { EIP712Domain: _, ...types } = data.types;
  try {
    return await verifyTypedData({
      address: who,
      domain: data.domain,
      types,
      primaryType: data.primaryType,
      message: data.message,
      signature,
    });
  } catch {
    return false;
  }
}
