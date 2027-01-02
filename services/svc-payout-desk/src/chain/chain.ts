import { sleep } from '@intafaced/contracts/sleep';
import type { TypedData } from '@intafaced/payout-desk-contract';
import {
  BlockNotFoundError,
  concat,
  createPublicClient,
  decodeEventLog,
  domainSeparator,
  encodeAbiParameters,
  encodeEventTopics,
  encodeFunctionData,
  getContractAddress,
  hashTypedData,
  http,
  keccak256,
  parseAbi,
  parseSignature,
  recoverAddress,
  serializeSignature,
  slice,
  toHex,
  TransactionReceiptNotFoundError,
  type Address,
  type Hex,
  type HttpTransport,
  type PublicClient,
  type TransactionReceipt,
} from 'viem';
import { chainUnavailable } from '../errors.js';
import { BLOCK_HASHES, LIST_CHECK, PAID_CHECK, SENT_CHECK } from './artifact.js';
import { DESK_ABI, RECEIVE_TYPES, SAFE_ABI, TOKEN_ABI } from './desk.js';
import { CHAIN, CIRCLE, TOKEN_DECIMALS, type Dollar } from './network.js';
import { deskCodeFor } from './place.js';
import { fieldOf, hexOf, lowerHex, messageOf, sure } from '@intafaced/feature-kit';

export interface Block {
  readonly number: bigint;
  readonly hash: Hex;
  readonly time: bigint;
}
/** A block as the node gives it, with the one before it. */
export interface Header extends Block {
  readonly parent: Hex;
}

export interface LandedLine {
  readonly address: Address;
  readonly units: bigint;
  readonly outcome: 'paid' | 'returned';
  readonly logIndex: number;
}
/** One payout as the chain has it. Every line comes from the token's own transfers, or from the contract's note that it came back. */
export interface Landing {
  readonly firm: Address;
  readonly chainPayoutId: Hex;
  readonly nonce: Hex;
  readonly txHash: Hex;
  readonly blockNumber: bigint;
  readonly blockHash: Hex;
  readonly blockTime: bigint;
  readonly logIndex: number;
  readonly submittedBy: Address;
  readonly taken: bigint;
  readonly paid: bigint;
  readonly returned: bigint;
  readonly gasUsed: bigint;
  /** In wei. */
  readonly cost: bigint;
  readonly lines: readonly LandedLine[];
}
/** For each payout on the chain, whether it is one of this desk. */
export type Ours = (list: ReadonlyArray<{ firm: Address; chainPayoutId: Hex }>) => Promise<boolean[]>;
/** Which payouts a question for a range is about: those `ours` recognises, or `only` this one. */
export interface Wanted {
  readonly ours: Ours;
  readonly only?: { readonly firm: Address; readonly chainPayoutId: Hex };
}

export type Trouble =
  | 'already_paid_out'
  | 'approval_cancelled'
  | 'authorization_expired'
  | 'signature_no_longer_valid'
  | 'second_approval_no_longer_valid'
  | 'insufficient_balance'
  | 'blocked_by_token'
  | 'too_much_gas'
  | 'refused';

const REVERTS: ReadonlyArray<readonly [RegExp, Trouble]> = [
  [/AlreadyPaidOut/, 'already_paid_out'],
  // Our contract refuses a second time before the token is asked, so for the token this can only mean: cancelled by the firm.
  [/authorization is used or canceled/i, 'approval_cancelled'],
  [/SecondApprovalInvalid/, 'second_approval_no_longer_valid'],
  [/NotEnoughGas/, 'too_much_gas'],
  [/authorization is expired/i, 'authorization_expired'],
  [/invalid signature/i, 'signature_no_longer_valid'],
  [/transfer amount exceeds balance/i, 'insufficient_balance'],
  // The app's own test dollars say it in one word.
  [/reverted[^\n]{0,24}: *balance\b/i, 'insufficient_balance'],
  [/blacklisted|Pausable: paused/i, 'blocked_by_token'],
  [/out ?of ?gas|gas required exceeds|exceeds allowance \(|intrinsic gas/i, 'too_much_gas'],
  [/execution reverted|reverted with/i, 'refused'],
];
/** Nodes give the contract's own errors as data. The first four bytes say which one. */
const SELECTORS: ReadonlyArray<readonly [Hex, Trouble]> = [
  [slice(keccak256(toHex('AlreadyPaidOut()')), 0, 4), 'already_paid_out'],
  [slice(keccak256(toHex('SecondApprovalInvalid()')), 0, 4), 'second_approval_no_longer_valid'],
  [slice(keccak256(toHex('NotEnoughGas()')), 0, 4), 'too_much_gas'],
];

const ERC1271 = parseAbi(['function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)']);
const L1_FEES = parseAbi(['function getL1FeeUpperBound(uint256 unsignedTxSize) view returns (uint256)']);
/** Base's own contract that knows what posting data to Ethereum costs. A local chain has none. */
const L1_FEE_CONTRACT = '0x420000000000000000000000000000000000000f';
const [PAID_OUT] = encodeEventTopics({ abi: DESK_ABI, eventName: 'PaidOut' });
const PAID_OUT_EVENT = sure(DESK_ABI.find((x) => x.type === 'event' && x.name === 'PaidOut'));
const HALF_ORDER = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;
/** More than an honest wallet needs to check a signature, and little enough that asking costs the node next to nothing. */
const READ_GAS = 5_000_000n;

/** How many blocks back the chain keeps the hashes itself. */
export const KEPT_HASHES = 8_191n;
/** A dollar without a list of refused addresses is asked for each of them by itself, so many at the same time. */
const CODES_AT_ONCE = 40;
/** Hashes in one answer. The answer passes as the code of a new contract, and that has at most 24,576 bytes, one word of them the count. */
export const HASHES_AT_ONCE = 767;
/** The node is there, but it cannot run this: the chain does not keep hashes, or the node has thrown the state of that old block away. */
const CANNOT =
  /revert|EVM error|missing trie node|state .{0,40}(not available|unavailable|pruned|not found)|pruned|historical state|no state/i;
const NOT_THERE_YET = /block not found|header not found|unknown block|header for hash not found|could not be found/i;

const clientOf = (rpcUrl: string): PublicClient<HttpTransport, typeof CHAIN> =>
  createPublicClient({
    chain: CHAIN,
    transport: http(rpcUrl, { timeout: 10_000, retryCount: 2 }),
    // Otherwise a hostile wallet contract could answer with an address of its choice, and we would send a request there (EIP-3668).
    ccipRead: false,
  });

const firmIn = (topic: Hex | undefined): Address => `0x${(topic ?? '').slice(-40).toLowerCase()}`;

function troubleIn(err: unknown): Trouble {
  const parts: string[] = [];
  for (let e: unknown = err, i = 0; e && i < 6; i++) {
    const data = fieldOf(e, 'data') ?? '';
    parts.push(
      String(fieldOf(e, 'message') ?? ''),
      String(fieldOf(e, 'details') ?? ''),
      typeof data === 'string' ? data : JSON.stringify(data),
    );
    e = fieldOf(e, 'cause');
  }
  const text = parts.join('\n');
  for (const [selector, outcome] of SELECTORS) if (text.includes(selector)) return outcome;
  for (const [pattern, outcome] of REVERTS) if (pattern.test(text)) return outcome;
  throw err;
}

export const digestOf = (data: TypedData): Hex =>
  hashTypedData({ ...data, domain: { ...data.domain, verifyingContract: hexOf(data.domain.verifyingContract) } });

const l1FeeOf = (receipt: TransactionReceipt): bigint => {
  const fee = fieldOf(receipt, 'l1Fee');
  return typeof fee === 'bigint' ? fee : 0n;
};
export const costOf = (receipt: TransactionReceipt): bigint =>
  // Base also charges for the data it posts to Ethereum; its receipts carry that as `l1Fee`.
  receipt.gasUsed * receipt.effectiveGasPrice + BigInt(l1FeeOf(receipt));

/** The signature in the form the token takes, or null when it is not this wallet's. For wallets without code. */
export async function ownSignature(signer: Address, hash: Hex, signature: Hex): Promise<Hex | null> {
  if (signature.length !== 132) return null;
  try {
    const parsed = parseSignature(signature);
    if (BigInt(parsed.s) > HALF_ORDER) return null;
    const normal = serializeSignature({ r: parsed.r, s: parsed.s, yParity: parsed.yParity });
    return lowerHex(await recoverAddress({ hash, signature: normal })) === lowerHex(signer) ? normal : null;
  } catch {
    return null;
  }
}

const headerOf = (block: { number: bigint; hash: Hex; timestamp: bigint; parentHash: Hex }): Header => ({
  number: block.number,
  hash: block.hash,
  time: block.timestamp,
  parent: block.parentHash,
});

export class Chain {
  readonly contract: Address;
  readonly dollar: Dollar;
  readonly client: PublicClient<HttpTransport, typeof CHAIN>;
  private readonly safes = new Map<Address, { at: number; safe: { owners: Address[]; threshold: number } }>();
  private feeSeen: { at: number; perGas: bigint } | undefined;
  private readonly balances = new Map<Address, { at: number; units: Promise<bigint> }>();

  constructor(
    rpcUrl: string,
    readonly logRange: number,
    { contract, dollar = CIRCLE }: { readonly contract: Address; readonly dollar?: Dollar | undefined },
  ) {
    this.contract = contract;
    this.dollar = dollar;
    this.client = clientOf(rpcUrl);
  }

  /** Reads the chain, the token and our contract, and refuses to start when any of them is not what we sign for. */
  async checkAtBoot(): Promise<void> {
    const chainId = await this.client.getChainId();
    if (chainId !== CHAIN.id)
      throw new Error(`payout_desk.wrong_chain: this network is ${chainId}; only ${CHAIN.id} (${CHAIN.name}) is allowed`);
    const { address, domain } = this.dollar;
    const token = { address, abi: TOKEN_ABI } as const;
    if ((await this.client.getCode({ address })) === undefined) throw new Error(`payout_desk.token_missing: no contract at ${address}`);
    const [separator, receiveType, decimals, code] = await Promise.all([
      this.client.readContract({ ...token, functionName: 'DOMAIN_SEPARATOR' }),
      this.client.readContract({ ...token, functionName: 'RECEIVE_WITH_AUTHORIZATION_TYPEHASH' }),
      this.client.readContract({ ...token, functionName: 'decimals' }),
      this.client.getCode({ address: this.contract }),
    ]);
    if (separator !== domainSeparator({ domain }))
      throw new Error('payout_desk.token_domain_changed: the token signs under another domain');
    if (receiveType !== keccak256(toHex(`ReceiveWithAuthorization(${RECEIVE_TYPES.map((f) => `${f.type} ${f.name}`).join(',')})`)))
      throw new Error('payout_desk.token_types_changed: the token expects another message');
    if (decimals !== TOKEN_DECIMALS) throw new Error(`payout_desk.token_decimals_changed: ${decimals}`);
    if (code !== deskCodeFor(address).runtime)
      throw new Error(`payout_desk.contract_wrong: the code at ${this.contract} is not the payout contract of this version`);
  }

  async latest(): Promise<Header> {
    return headerOf(await this.client.getBlock({ blockTag: 'latest' }));
  }

  /** The block Base calls final: about a quarter of an hour old. It cannot be replaced any more. */
  async finalized(): Promise<Header> {
    return headerOf(await this.client.getBlock({ blockTag: 'finalized' }));
  }

  /** Null when the node we reached does not have this block (yet). */
  async block(which: bigint | Hex): Promise<Header | null> {
    try {
      return headerOf(await this.client.getBlock(typeof which === 'bigint' ? { blockNumber: which } : { blockHash: which }));
    } catch (err) {
      if (err instanceof BlockNotFoundError) return null;
      throw err;
    }
  }

  /**
   * The hashes of these earlier blocks in the past of the block `of`, all in one question. None may be more than `KEPT_HASHES` before it.
   * Null when this node or chain cannot say it in this way, now and probably later. Throws when it did not answer, does not know `of`, or
   * refuses in words we do not know. Whether it answered for `of` and not for a block of its own choice, the caller has to check: see `Line`.
   */
  async pastOf(of: Hex, numbers: readonly bigint[]): Promise<Hex[] | null> {
    const data = concat([BLOCK_HASHES.creationCode, encodeAbiParameters([{ type: 'uint256[]' }], [[...numbers]])]);
    for (let tries = 0; ; tries++) {
      try {
        const answer = await this.client.call({ data, blockHash: of });
        if (answer.data?.length !== 66 + numbers.length * 64) return null;
        return numbers.map((_, i) => hexOf(`0x${sure(answer.data).slice(66 + i * 64, 130 + i * 64)}`));
      } catch (err) {
        const text = err instanceof Error ? `${err.message} ${String(fieldOf(err, 'details') ?? '')}` : String(err);
        if (CANNOT.test(text)) return null;
        // Behind the address there are several nodes, and one of them has not heard of the newest block for a moment.
        if (!NOT_THERE_YET.test(text) || tries >= 2) throw err;
        await sleep(150);
      }
    }
  }

  async receipt(hash: Hex): Promise<TransactionReceipt | null> {
    try {
      return await this.client.getTransactionReceipt({ hash });
    } catch (err) {
      if (err instanceof TransactionReceiptNotFoundError) return null;
      throw err;
    }
  }

  /**
   * Remembered for a few seconds: it is only shown, never used to decide. Whoever has the link to an approval can ask for it as often as they
   * like, and for the node it stays one question.
   */
  async balance(wallet: Address): Promise<bigint> {
    const known = this.balances.get(wallet);
    if (known && Date.now() - known.at < 2_000) return known.units;
    const units = this.client.readContract({ address: this.dollar.address, abi: TOKEN_ABI, functionName: 'balanceOf', args: [wallet] });
    if (this.balances.size > 1_000) this.balances.clear();
    this.balances.set(wallet, { at: Date.now(), units });
    units.catch(() => this.balances.delete(wallet));
    return units;
  }

  /**
   * Asks the contract itself whether it has paid this payout by the block `of`. In the same answer stands which block it is for: its number
   * and the hash of the one before it. A node may take no notice of `of`, so the caller has to compare: see `proof.ts`.
   */
  async paidAt(firm: Address, chainPayoutId: Hex, of: Hex): Promise<{ paid: boolean; number: bigint; parent: Hex }> {
    const args = encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'bytes32' }], [this.contract, firm, chainPayoutId]);
    const { data } = await this.client.call({ data: concat([PAID_CHECK.creationCode, args]), blockHash: of });
    if (data?.length !== 2 + 3 * 64) throw new Error('the node did not say whether the contract has paid');
    return { number: BigInt(data.slice(0, 66)), parent: `0x${data.slice(66, 130)}`, paid: BigInt(`0x${data.slice(130)}`) === 1n };
  }

  /**
   * How many transactions this account had sent by the block `of`. The number is proven by the address that a contract of this account would
   * get there. Which block that was stands in the same answer, and the caller has to compare: see `proof.ts`.
   */
  async sentAt(address: Address, of: Hex): Promise<{ count: bigint; number: bigint; parent: Hex }> {
    const [{ data }, claimed] = await Promise.all([
      this.client.call({ account: address, data: SENT_CHECK.creationCode, blockHash: of }),
      this.client.getTransactionCount({ address, blockHash: of }),
    ]);
    if (data?.length !== 2 + 3 * 64) throw new Error('the node did not say how many transactions the account has sent');
    const count = BigInt(claimed);
    if (lowerHex(getContractAddress({ from: address, nonce: count })) !== `0x${data.slice(-40)}`)
      throw new Error('the node gave two numbers of transactions that do not fit together');
    return { count, number: BigInt(data.slice(0, 66)), parent: `0x${data.slice(66, 130)}` };
  }

  /** What the contract would do with this call now, sent by `from` with this much gas. Throws only when the network did not answer. */
  async simulate(data: Hex, from: Address, gas: bigint): Promise<'ok' | Trouble> {
    try {
      await this.client.call({ to: this.contract, data, gas, account: from });
      return 'ok';
    } catch (err) {
      return troubleIn(err);
    }
  }

  /** The gas this call needs, or why it cannot be sent with at most `most`. Throws only when the network did not answer. */
  async estimate(data: Hex, from: Address, most: bigint): Promise<bigint | Trouble> {
    try {
      const needed = await this.client.estimateGas({ account: from, to: this.contract, data, gas: most });
      // The public Base Sepolia node ignores the ceiling it is given here, so it is checked again.
      return needed > most ? 'too_much_gas' : needed;
    } catch (err) {
      return troubleIn(err);
    }
  }

  /** What one unit of gas costs now, tip included. Looked up at most every ten seconds. */
  private async gasPrice(): Promise<bigint> {
    if (this.feeSeen && Date.now() - this.feeSeen.at < 10_000) return this.feeSeen.perGas;
    const [block, tip] = await Promise.all([this.client.getBlock({ blockTag: 'latest' }), this.client.estimateMaxPriorityFeePerGas()]);
    this.feeSeen = { at: Date.now(), perGas: (block.baseFeePerGas ?? 0n) + tip };
    return this.feeSeen.perGas;
  }

  /** What paying this many people will cost in wei, a little on the high side. The gas per person was measured on Anvil with the real contract. */
  async estimateCost(people: number): Promise<{ gas: bigint; wei: bigint }> {
    const gas = 135_000n + 30_000n * BigInt(people);
    const bytes = BigInt(700 + 32 * people);
    const [perGas, posting] = await Promise.all([
      this.gasPrice(),
      this.client
        .readContract({ address: L1_FEE_CONTRACT, abi: L1_FEES, functionName: 'getL1FeeUpperBound', args: [bytes] })
        // A chain that posts nowhere else has no such contract, and then it costs nothing. Any other error means that nobody knows.
        .catch((err: unknown) => {
          if (/returned no data/i.test(messageOf(err))) return 0n;
          throw err;
        }),
    ]);
    return { gas, wei: gas * perGas + posting };
  }

  /** Which of these addresses the token blocks, and which are contracts. One call for the whole list. */
  async checkAddresses(addresses: readonly Address[]): Promise<{ blocked: Set<Address>; contracts: Set<Address> }> {
    const blocked = new Set<Address>();
    const contracts = new Set<Address>();
    if (addresses.length === 0) return { blocked, contracts };
    if (!this.dollar.refusesAddresses) {
      for (let i = 0; i < addresses.length; i += CODES_AT_ONCE) {
        const some = addresses.slice(i, i + CODES_AT_ONCE);
        const codes = await Promise.all(some.map((address) => this.client.getCode({ address })));
        some.forEach((address, n) => codes[n] !== undefined && codes[n] !== '0x' && contracts.add(address));
      }
      return { blocked, contracts };
    }
    const args = encodeAbiParameters([{ type: 'address' }, { type: 'address[]' }], [this.dollar.address, [...addresses]]);
    const { data } = await this.client.call({ data: concat([LIST_CHECK.creationCode, args]) });
    if (data === undefined || data.length !== 2 + addresses.length * 2) throw new Error('the node did not answer the address check');
    addresses.forEach((address, i) => {
      const flag = Number.parseInt(data.slice(2 + i * 2, 4 + i * 2), 16);
      if (flag & 1) blocked.add(address);
      if (flag & 2) contracts.add(address);
    });
    return { blocked, contracts };
  }

  /** The owners of a Safe and how many of them must sign, or null when this is not a Safe. Remembered for a few seconds, which is
   * enough for showing them. `fresh`: whenever something is decided, because an owner may have been removed a moment ago. */
  async safe(address: Address, fresh = false): Promise<{ owners: Address[]; threshold: number } | null> {
    const known = this.safes.get(address);
    if (!fresh && known && Date.now() - known.at < 5_000) return known.safe;
    const code = await this.client.getCode({ address });
    if (code === undefined || code === '0x') return null;
    // The library passes the gas on, and its type does not say so.
    const safe = { address, abi: SAFE_ABI, gas: READ_GAS };
    try {
      const [owners, threshold] = await Promise.all([
        this.client.readContract({ ...safe, functionName: 'getOwners' }),
        this.client.readContract({ ...safe, functionName: 'getThreshold' }),
      ]);
      if (owners.length === 0 || owners.length > 100 || threshold < 1n || threshold > BigInt(owners.length)) return null;
      const found = { owners: owners.map(lowerHex), threshold: Number(threshold) };
      if (this.safes.size > 1_000) this.safes.clear();
      this.safes.set(address, { at: Date.now(), safe: found });
      return found;
    } catch (err) {
      if (/revert|returned no data|out ?of ?gas|decod|bounds|invalid/i.test(err instanceof Error ? err.message : '')) return null;
      throw err;
    }
  }

  /**
   * The signature in the form the token takes, or null when the token would refuse it. Same rule as the token's: a wallet without
   * code is recovered from the signature; a contract wallet is asked (ERC-1271).
   */
  async acceptSignature(signer: Address, hash: Hex, signature: Hex): Promise<Hex | null> {
    const code = await this.client.getCode({ address: signer });
    if (code === undefined || code === '0x') return ownSignature(signer, hash, signature);
    try {
      const { data: answer } = await this.client.call({
        to: signer,
        data: encodeFunctionData({ abi: ERC1271, functionName: 'isValidSignature', args: [hash, signature] }),
        gas: READ_GAS,
      });
      return answer?.startsWith('0x1626ba7e') ? signature : null;
    } catch (err) {
      if (/revert|out ?of ?gas/i.test(err instanceof Error ? err.message : '')) return null;
      throw err;
    }
  }

  /**
   * The payouts in blocks `from`..`to` that `ours` recognises. Anybody can use the contract, so only those are read in full. Null when
   * the node does not have all of it. Every block in the answer still has to be looked up on the line, see `Line`.
   */
  async readRange(from: bigint, to: bigint, { ours, only }: Wanted): Promise<Landing[] | null> {
    const all = await this.client.getLogs({
      address: this.contract,
      event: PAID_OUT_EVENT,
      args: only ? { firm: only.firm, id: only.chainPayoutId } : {},
      fromBlock: from,
      toBlock: to,
    });
    const known = await ours(all.map((l) => ({ firm: firmIn(l.topics[1]), chainPayoutId: lowerHex(sure(l.topics[2])) })));
    const logs = all.filter((_, i) => known[i]);
    const landings: Landing[] = [];
    for (const hash of new Set(logs.map((l) => sure(l.transactionHash)))) {
      const receipt = await this.receipt(hash);
      if (receipt === null || !logs.some((l) => l.transactionHash === hash && l.blockHash === receipt.blockHash)) return null;
      landings.push(...(await this.landingsIn(receipt)));
    }
    return landings;
  }

  /** The payouts one transaction made. */
  async landingsIn(receipt: TransactionReceipt): Promise<Landing[]> {
    const ours = receipt.logs.filter((l) => lowerHex(l.address) === this.contract && l.topics[0] === PAID_OUT);
    if (receipt.status !== 'success' || ours.length === 0) return [];
    const block = await this.block(receipt.blockNumber);
    if (block === null || block.hash !== receipt.blockHash) throw new Error(`block ${receipt.blockNumber} changed while it was read`);
    return ours.map((last) =>
      decodeLanding(receipt, { closing: last.logIndex, contract: this.contract, blockTime: block.time, token: this.dollar.address }),
    );
  }
}

/**
 * Walks back from the contract's closing event to the transfer that brought the money in. In between there is one entry for each line:
 * the token's transfer to the person, or the contract's note that the token refused. Anything else there means that this is not the
 * contract we know, and nothing is concluded from it.
 */
export function decodeLanding(
  receipt: TransactionReceipt,
  { closing, contract, blockTime, token = CIRCLE.address }: { closing: number; contract: Address; blockTime: bigint; token?: Address },
): Landing {
  const strange = (why: string) => new Error(`payout_desk.landing_unreadable: ${receipt.transactionHash} ${why}`);
  const logs = receipt.logs.filter((l) => l.logIndex <= closing).sort((a, b) => a.logIndex - b.logIndex);
  const last = decodeEventLog({ abi: DESK_ABI, eventName: 'PaidOut', data: sure(logs.at(-1)).data, topics: sure(logs.at(-1)).topics });
  const { firm, id, authorization, people, paid, returned } = last.args;
  const taken = paid + returned;
  const lines: LandedLine[] = [];
  let at = logs.length - 2;
  const transfer = (i: number) => {
    const log = logs[i];
    if (!log || lowerHex(log.address) !== token) return null;
    try {
      const { args } = decodeEventLog({ abi: TOKEN_ABI, eventName: 'Transfer', data: log.data, topics: log.topics });
      return { from: lowerHex(args.from), to: lowerHex(args.to), value: args.value, logIndex: log.logIndex };
    } catch {
      return null;
    }
  };
  if (returned > 0n) {
    const back = transfer(at--);
    if (!back || back.from !== contract || back.to !== lowerHex(firm) || back.value !== returned)
      throw strange('has no return to the firm');
  }
  for (let left = Number(people); left > 0; left--, at--) {
    const sent = transfer(at);
    if (sent) {
      if (sent.from !== contract) throw strange(`has a foreign transfer at line ${left}`);
      lines.unshift({ address: sent.to, units: sent.value, outcome: 'paid', logIndex: sent.logIndex });
      continue;
    }
    const log = logs[at];
    if (!log || lowerHex(log.address) !== contract) throw strange(`has nothing for line ${left}`);
    const { args } = decodeEventLog({ abi: DESK_ABI, eventName: 'LineReturned', data: log.data, topics: log.topics });
    if (args.id !== id || Number(args.index) !== left - 1) throw strange(`has another line at ${left}`);
    lines.unshift({ address: lowerHex(args.to), units: args.amount, outcome: 'returned', logIndex: log.logIndex });
  }
  const incoming = transfer(at);
  if (!incoming || incoming.from !== lowerHex(firm) || incoming.to !== contract || incoming.value !== taken)
    throw strange('has no transfer from the firm');
  const sum = (outcome: LandedLine['outcome']) => lines.reduce((all, l) => (l.outcome === outcome ? all + l.units : all), 0n);
  if (sum('paid') !== paid || sum('returned') !== returned) throw strange('does not add up');
  return {
    firm: lowerHex(firm),
    chainPayoutId: lowerHex(id),
    nonce: lowerHex(authorization),
    txHash: receipt.transactionHash,
    blockNumber: receipt.blockNumber,
    blockHash: receipt.blockHash,
    blockTime,
    logIndex: closing,
    submittedBy: lowerHex(receipt.from),
    taken,
    paid,
    returned,
    gasUsed: receipt.gasUsed,
    cost: costOf(receipt),
    lines,
  };
}

/** Runs a chain read for a request; an unanswered one becomes the named refusal. */
export async function onChain<T>(read: Promise<T>): Promise<T> {
  try {
    return await read;
  } catch {
    throw chainUnavailable();
  }
}
