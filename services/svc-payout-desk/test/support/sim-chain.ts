/* oxlint-disable typescript/no-explicit-any -- open JSON from the service and fakes with only some of its parts */
import {
  concat,
  decodeFunctionData,
  hexToBigInt,
  keccak256,
  numberToHex,
  parseTransaction,
  sliceHex,
  toHex,
  type Address,
  type Hex,
  type TransactionReceipt,
} from 'viem';
import {
  costOf,
  digestOf,
  KEPT_HASHES,
  type Chain,
  type Header,
  type LandedLine,
  type Landing,
  type Wanted,
  type Trouble,
} from '../../src/chain/chain.js';
import { CIRCLE } from '../../src/chain/network.js';
import { authorizationNonce, DESK_ABI, firmTypedData, listHash, NOBODY, secondTypedData, type PayLine } from '../../src/chain/desk.js';

/**
 * A chain in memory with the payout contract's rules, for runs with thousands of sequences. It has one account that sends (ours) and any
 * number of strangers. What it does with a list is written down here a second time, in few lines, on purpose: the same rules were
 * held against the real contract on Anvil. Signatures are hashes that only the test can make.
 */
type Op =
  | { kind: 'pay'; hash: Hex; data: Hex; from: Address; nonce: bigint | null }
  | { kind: 'empty'; hash: Hex; from: Address; nonce: bigint }
  | { kind: 'block'; who: Address }
  | { kind: 'unblock'; who: Address }
  | { kind: 'move'; who: Address; units: bigint };
interface SimBlock extends Header {
  readonly ops: Op[];
  readonly results: Map<Hex, { landed: Landing | null }>;
}
/**
 * What a node is asked. `old`: which block has this number, one that is final. `state`: about the state at a block given by its hash.
 * `past`: which blocks came before one given by its hash.
 */
type Question = 'block' | 'old' | 'past' | 'logs' | 'receipt' | 'state' | 'now' | 'send';
interface Waiting {
  hash: Hex;
  nonce: bigint;
  data: Hex | null;
  fee: bigint;
  tip: bigint;
}
const FEE = 1_000_000_000n;
export const FINAL_AFTER = 20;
/** Two seconds for each block. Final blocks are older than this, as on Base. */
export const FINAL_SECONDS = 30;
/** Three blocks, the payout's own included. */
export const PAID_AFTER_SECONDS = 4;
export const signed = (who: Address, digest: Hex): Hex =>
  concat([keccak256(concat([who.toLowerCase() as Hex, digest])), `0x${'00'.repeat(33)}`]);

export class SimChain {
  readonly contract: Address = `0x${'de'.repeat(20)}`;
  readonly dollar = CIRCLE;
  logRange = 200;
  readonly blocks: SimBlock[] = [];
  readonly waiting: Waiting[] = [];
  automine = true;
  /** What the network asks for one unit of gas, as the relayer is told. What is paid in the end is always FEE. */
  asks = FEE;
  /** Seconds from one block to the next. Base puts several blocks into one second. */
  pace: () => bigint = () => 2n;
  /** Nodes that answer badly: called before every question, may throw. */
  trouble: () => void = () => undefined;
  /**
   * A second node behind the same address, on a branch that is gone or a few blocks behind. `which` says for every single question
   * whether it is the one that answers. `of`: the hash of the block that is asked about, when there is one.
   */
  other: { blocks: SimBlock[]; fork: number; grows: boolean } | null = null;
  which: (question: Question, of?: Hex) => boolean = () => false;
  /** A node that takes no notice of which block it is asked about, and answers for its own newest one. Asked for `past` and `state`. */
  deaf: (question: Question, of: Hex) => boolean = () => false;
  /** How often it did. */
  misheard = 0;
  /** How many blocks lie on top of one that a node calls final. */
  finalAfter = FINAL_AFTER;
  /** For how many of its newest blocks a node knows the state. Base's public node still knows it at the final one; others keep fewer. */
  remembers = 2 * FINAL_AFTER;
  /** What a node says that our account has sent, instead of what is true. It has no proof for it. */
  claims: () => bigint | null = () => null;
  /** What happens while an answer is on its way: it is of the time before. */
  between: (question: Question) => unknown = () => undefined;
  /** How often it answered. */
  strayed = 0;
  /** Every payout whose block was dropped, by its number on the chain, and how often. */
  readonly dropped = new Map<Hex, number>();
  private branch = 0;
  /**
   * A day ahead of this computer. The service reads how old its newest block is by its own clock, and the time in here goes by with the blocks alone: behind
   * it, every test would begin with a chain that has stood still. A fixed day, as it was before, comes sooner or later.
   */
  private clock = BigInt(Math.floor(Date.now() / 1000) + 86_400);

  constructor(private readonly relayer: Address) {
    this.mine();
  }
  get app(): Chain {
    return asChain(this);
  }

  // ---- what the world does

  /** The state after the last of these blocks. */
  private state(blocks: readonly SimBlock[] = this.blocks) {
    const balance = new Map<Address, bigint>();
    const blocked = new Set<Address>();
    const paid = new Set<string>();
    let sent = 0n;
    const add = (who: Address, units: bigint) => balance.set(who, (balance.get(who) ?? 0n) + units);
    for (const b of blocks)
      for (const op of b.ops) {
        if (op.kind === 'block') blocked.add(op.who);
        else if (op.kind === 'unblock') blocked.delete(op.who);
        else if (op.kind === 'move') add(op.who, op.units);
        else {
          if (op.nonce !== null) sent++;
          const landed = b.results.get(op.hash)?.landed;
          if (!landed) continue;
          paid.add(`${landed.firm}:${landed.chainPayoutId}`);
          add(landed.firm, -landed.paid);
          for (const l of landed.lines) if (l.outcome === 'paid') add(l.address, l.units);
        }
      }
    return { balance, blocked, paid, sent };
  }

  /** What the contract does with a call in a block with this time. */
  private run(
    data: Hex,
    time: bigint,
    s: ReturnType<SimChain['state']>,
  ): Trouble | { lines: LandedLine[]; firm: Address; id: Hex; nonce: Hex; total: bigint } {
    const { args } = decodeFunctionData({ abi: DESK_ABI, data });
    const given: any = args;
    const [p, words, firmSignature, secondSignature]: [
      { firm: Address; id: Hex; secondApprover: Address; validBefore: bigint },
      bigint[],
      Hex,
      Hex,
    ] = given;
    const firm = p.firm.toLowerCase() as Address;
    const second = p.secondApprover === NOBODY ? null : (p.secondApprover.toLowerCase() as Address);
    const lines: PayLine[] = words.map((word) => ({
      address: sliceHex(numberToHex(word, { size: 32 }), 12) as Address,
      units: word >> 160n,
    }));
    const terms = { contract: this.contract, firm, chainPayoutId: p.id, secondApprover: second, validBefore: p.validBefore };
    const nonce = authorizationNonce(terms, listHash(lines));
    const total = lines.reduce((all, l) => all + l.units, 0n);
    if (s.paid.has(`${firm}:${p.id}`)) return 'already_paid_out';
    if (second !== null && secondSignature !== signed(second, digestOf(secondTypedData(terms, { nonce, total, people: lines.length }))))
      return 'second_approval_no_longer_valid';
    if (time >= p.validBefore) return 'authorization_expired';
    if (firmSignature !== signed(firm, digestOf(firmTypedData(terms, nonce, total)))) return 'signature_no_longer_valid';
    if ((s.balance.get(firm) ?? 0n) < total) return 'insufficient_balance';
    const done = lines.map((l, i): LandedLine => ({ ...l, outcome: s.blocked.has(l.address) ? 'returned' : 'paid', logIndex: i + 1 }));
    return { lines: done, firm, id: p.id, nonce, total };
  }

  /** Puts these into a new block, and what waits as well unless blocks are held back. */
  mine(ops: Op[] = [], seconds = this.pace()): void {
    this.clock += seconds;
    const number = BigInt(this.blocks.length);
    const hash = keccak256(toHex(`${this.branch}:${number}:${this.clock}`));
    const block: SimBlock = {
      number,
      hash,
      parent: this.blocks.at(-1)?.hash ?? toHex(0, { size: 32 }),
      time: this.clock,
      ops: [],
      results: new Map(),
    };
    this.blocks.push(block);
    if (this.other?.grows) {
      const last = this.other.blocks.at(-1)!;
      const there = { number: last.number + 1n, parent: last.hash, time: last.time + seconds, ops: [], results: new Map() };
      this.other.blocks.push({ ...there, hash: keccak256(toHex(`other:${last.hash}:${there.time}`)) });
    }
    const put = (op: Op) => {
      // What there was before it. Working that out reads the whole chain, so only for the one kind that asks.
      const s = op.kind === 'pay' ? this.state() : null;
      block.ops.push(op);
      if (op.kind === 'empty') block.results.set(op.hash, { landed: null });
      if (op.kind !== 'pay' || s === null) return;
      const r = this.run(op.data, block.time, s);
      if (typeof r === 'string') return void block.results.set(op.hash, { landed: null });
      const sum = (outcome: string) => r.lines.reduce((all, l) => (l.outcome === outcome ? all + l.units : all), 0n);
      const landed: Landing = {
        firm: r.firm,
        chainPayoutId: r.id,
        nonce: r.nonce,
        txHash: op.hash,
        blockNumber: number,
        blockHash: hash,
        blockTime: block.time,
        logIndex: block.ops.length * 1_000,
        submittedBy: op.from,
        taken: r.total,
        paid: sum('paid'),
        returned: sum('returned'),
        gasUsed: 100_000n,
        cost: 100_000n * FEE,
        lines: r.lines.map((l) => ({ ...l, logIndex: l.logIndex + block.ops.length * 1_000 })),
      };
      block.results.set(op.hash, { landed });
    };
    for (const op of ops) put(op);
    for (let next = this.waiting.length > 0 ? this.state().sent : 0n; ; next++) {
      const at = this.waiting.findIndex((t) => t.nonce === next);
      if (at < 0) break;
      const [t] = this.waiting.splice(at, 1);
      put(
        t!.data === null
          ? { kind: 'empty', hash: t!.hash, from: this.relayer, nonce: next }
          : { kind: 'pay', hash: t!.hash, data: t!.data, from: this.relayer, nonce: next },
      );
    }
  }
  pass(blocks: number): void {
    for (let i = 0; i < blocks; i++) this.mine();
  }
  time(seconds: number): void {
    this.mine([], BigInt(seconds));
  }
  /**
   * Replaces the newest blocks by as many others with nothing in them. The clock may stand earlier afterwards. With `left`, one node stays
   * on the old branch, and goes on with it if it `grows`.
   */
  reorganise(depth: number, left: { grows: boolean } | null = null): void {
    const kept = Math.max(1, this.blocks.length - depth);
    this.other = left && { blocks: [...this.blocks], fork: kept, grows: false };
    const gone = this.blocks.splice(kept);
    for (const b of gone)
      for (const { landed } of b.results.values())
        if (landed) this.dropped.set(landed.chainPayoutId, (this.dropped.get(landed.chainPayoutId) ?? 0) + 1);
    this.branch++;
    this.clock = this.blocks.at(-1)!.time;
    this.waiting.length = 0;
    const held = this.automine;
    this.automine = true;
    for (const _ of gone) this.mine();
    this.automine = held;
    if (this.other) this.other.grows = left!.grows;
  }
  /** One node is on a branch of its own that parted from ours at block `fork` and has this many blocks. */
  strand(fork: number, length: number): void {
    const blocks = this.blocks.slice(0, fork);
    while (blocks.length < length) {
      const last = blocks.at(-1)!;
      const hash = keccak256(toHex(`stranded:${last.hash}`));
      blocks.push({ number: last.number + 1n, hash, parent: last.hash, time: last.time + 2n, ops: [], results: new Map() });
    }
    this.other = { blocks, fork, grows: false };
  }
  /** One node stops hearing of new blocks, and misses the newest ones already. */
  fallBehind(by: number): void {
    const blocks = this.blocks.slice(0, Math.max(1, this.blocks.length - by));
    this.other = { blocks, fork: blocks.length, grows: false };
  }
  stranger(data: Hex, tag: string): void {
    this.mine([{ kind: 'pay', hash: keccak256(concat([data, toHex(tag)])), data, from: `0x${'77'.repeat(20)}`, nonce: null }]);
  }
  /** Every payment to a person on the chain as it is now. */
  payments(): Array<{ to: Address; units: bigint; id: Hex }> {
    return this.blocks.flatMap((b) =>
      [...b.results.values()].flatMap(({ landed }) =>
        landed
          ? landed.lines.filter((l) => l.outcome === 'paid').map((l) => ({ to: l.address, units: l.units, id: landed.chainPayoutId }))
          : [],
      ),
    );
  }
  /** What our account has paid in fees in blocks after this time, by the chain's own receipts: also for what failed, and for empty ones. */
  async fees(after: bigint): Promise<bigint> {
    let all = 0n;
    for (const b of this.blocks)
      for (const op of b.ops)
        if (b.time > after && 'nonce' in op && op.nonce !== null && op.from === this.relayer) all += costOf((await this.receipt(op.hash))!);
    return all;
  }
  holds = (who: Address): bigint => this.state().balance.get(who) ?? 0n;

  // ---- what the service asks

  /** The blocks of the node that answers this question. */
  private ask(question: Question, of?: Hex): readonly SimBlock[] {
    this.trouble();
    if (this.other === null || !this.which(question, of)) return this.blocks;
    this.strayed++;
    return this.other.blocks;
  }
  private async after<T>(question: Question, answer: T): Promise<T> {
    await this.between(question);
    return answer;
  }
  latest = async (): Promise<Header> => this.ask('block').at(-1)!;
  /** A node that calls a block final too early: so many before the newest one, if that is young. Asked every time. */
  hasty: () => number | null = () => null;
  /** How often it did. */
  hastened = 0;
  finalized = async (): Promise<Header> => {
    const blocks = this.ask('block');
    const early = blocks.at(-1 - (this.hasty() ?? blocks.length));
    // Young by the newest block that any node has: a few blocks deep and before a long gap in time is not what this is about.
    const newest = [this.blocks, this.other?.blocks ?? []].map((list) => list.at(-1)?.time ?? 0n).reduce((x, y) => (x > y ? x : y));
    if (early && newest - early.time < BigInt(FINAL_SECONDS)) {
      this.hastened++;
      return early;
    }
    const deep = blocks.length - 1 - this.finalAfter;
    // A node on a branch that is gone never hears that one of its own blocks is final.
    return blocks[Math.max(0, blocks === this.blocks ? deep : Math.min(deep, this.other!.fork - 1))]!;
  };
  block = async (which: bigint | Hex): Promise<Header | null> => {
    const old = typeof which === 'bigint' && which < BigInt(this.blocks.length - this.finalAfter);
    const blocks = this.ask(old ? 'old' : 'block');
    return this.after('block', (typeof which === 'bigint' ? blocks[Number(which)] : blocks.find((b) => b.hash === which)) ?? null);
  };
  /** Whether the chain keeps the hashes of its past itself. Without that every block is asked for by itself. */
  keepsHashes: () => boolean = () => true;
  /** How often a question about the past was answered. */
  pasts = 0;
  pastOf = async (of: Hex, numbers: readonly bigint[]): Promise<Hex[] | null> => {
    const blocks = this.ask('past', of);
    const at = this.place(blocks, 'past', of);
    // As the chain does it: never itself, and never further back than it keeps them.
    const kept = (n: bigint) => n >= 0n && n < BigInt(at) && BigInt(at) - n <= KEPT_HASHES;
    if (!this.keepsHashes() || at < blocks.length - this.remembers || !numbers.every(kept)) return null;
    this.pasts++;
    return this.after(
      'past',
      numbers.map((n) => blocks[Number(n)]!.hash),
    );
  };
  /** Which of its blocks the node answers for. */
  private place(blocks: readonly SimBlock[], question: Question, of: Hex): number {
    if (this.deaf(question, of)) {
      this.misheard++;
      return blocks.length - 1;
    }
    const at = blocks.findLastIndex((b) => b.hash === of);
    if (at < 0) throw new Error('the node is busy: header not found');
    return at;
  }
  private find(blocks: readonly SimBlock[], hash: Hex) {
    for (const b of blocks) {
      const result = b.results.get(hash);
      if (result) return { b, op: b.ops.find((o) => 'hash' in o && o.hash === hash)!, result };
    }
    return null;
  }
  receipt = async (hash: Hex): Promise<TransactionReceipt | null> => {
    const found = this.find(this.ask('receipt'), hash);
    if (!found) return null;
    const status = found.op.kind === 'empty' || found.result.landed ? 'success' : 'reverted';
    return {
      transactionHash: hash,
      blockNumber: found.b.number,
      blockHash: found.b.hash,
      status,
      gasUsed: 100_000n,
      effectiveGasPrice: FEE,
    } as TransactionReceipt;
  };
  landingsIn = async (receipt: TransactionReceipt): Promise<Landing[]> => {
    const found = this.find(this.ask('receipt'), receipt.transactionHash);
    if (found?.b.hash !== receipt.blockHash) throw new Error('the node is busy: the block changed while it was read');
    return found.result.landed ? [found.result.landed] : [];
  };
  /** The blocks up to this one, when the node still knows the state there. */
  private until(hash: Hex): readonly SimBlock[] {
    const blocks = this.ask('state', hash);
    const at = this.place(blocks, 'state', hash);
    if (at < blocks.length - this.remembers) throw new Error('the node is busy: missing trie node');
    return blocks.slice(0, at + 1);
  }
  sentAt = async (_: Address, hash: Hex): Promise<{ count: bigint; number: bigint; parent: Hex }> => {
    const blocks = this.until(hash);
    const { number, parent } = blocks.at(-1)!;
    const sent = this.state(blocks).sent;
    if ((this.claims() ?? sent) !== sent) throw new Error('the node gave two numbers of transactions that do not fit together');
    return this.after('state', { count: this.state(blocks).sent, number, parent });
  };
  paidAt = async (firm: Address, id: Hex, hash: Hex): Promise<{ paid: boolean; number: bigint; parent: Hex }> => {
    const blocks = this.until(hash);
    const { number, parent } = blocks.at(-1)!;
    const paid = blocks.some((b) => [...b.results.values()].some((r) => r.landed?.firm === firm && r.landed.chainPayoutId === id));
    return this.after('state', { paid, number, parent });
  };
  readRange = async (from: bigint, to: bigint, { ours }: Pick<Wanted, 'ours'>): Promise<Landing[] | null> => {
    const all = this.ask('logs')
      .slice(Number(from), Number(to) + 1)
      .flatMap((b) => [...b.results.values()].flatMap((r) => (r.landed ? [r.landed] : [])));
    const known = await ours(all);
    return this.after(
      'logs',
      all.filter((_, i) => known[i]),
    );
  };
  simulate = async (data: Hex): Promise<'ok' | Trouble> => {
    const blocks = this.ask('now');
    const r = this.run(data, blocks.at(-1)!.time, this.state(blocks));
    return typeof r === 'string' ? r : 'ok';
  };
  estimate = async (): Promise<bigint> => 100_000n;
  estimateCost = async () => ({ gas: 100_000n, wei: 100_000n * FEE });
  balance = async (who: Address): Promise<bigint> => this.holds(who);
  safe = async (): Promise<null> => null;
  checkAddresses = async (list: readonly Address[]) => ({
    blocked: new Set(list.filter((a) => this.state().blocked.has(a))),
    contracts: new Set<Address>(),
  });
  acceptSignature = async (who: Address, digest: Hex, signature: Hex): Promise<Hex | null> =>
    signature === signed(who, digest) ? signature : null;

  client = {
    getBalance: async () => 10n ** 21n,
    getBlock: async () => ({ baseFeePerGas: this.asks }),
    estimateMaxPriorityFeePerGas: async () => 1n,
    sendRawTransaction: async ({ serializedTransaction }: { serializedTransaction: Hex }): Promise<Hex> => {
      const blocks = this.ask('send');
      const t = parseTransaction(serializedTransaction);
      const hash = keccak256(serializedTransaction);
      const nonce = BigInt(t.nonce ?? 0);
      if (nonce < this.state(blocks).sent) throw new Error('nonce too low');
      // That node takes it, and nobody else ever hears of it.
      if (blocks !== this.blocks) return hash;
      const same = this.waiting.findIndex((x) => x.nonce === nonce);
      if (same >= 0) {
        if (this.waiting[same]!.hash === hash) throw new Error('already known');
        // As nodes do it: a tenth more, of both.
        const old = this.waiting[same]!;
        if ((t.maxFeePerGas ?? 0n) * 10n < old.fee * 11n || (t.maxPriorityFeePerGas ?? 0n) * 10n < old.tip * 11n)
          throw new Error('replacement transaction underpriced');
        this.waiting.splice(same, 1);
      }
      this.waiting.push({ hash, nonce, data: t.data ?? null, fee: t.maxFeePerGas ?? 0n, tip: t.maxPriorityFeePerGas ?? 0n });
      if (this.automine) this.mine();
      return hash;
    },
  };
}
/** For lists that never went through the service. */
export const addressOf = (seed: number): Address => sliceHex(keccak256(toHex(`person ${seed}`)), 12) as Address;
export const wordOf = (hex: Hex): bigint => hexToBigInt(hex);

/** What the app takes for a chain: this has all of it that the app asks for. */
const asChain = (sim: any): Chain => sim;
/** The chain in memory that this test gave to the app. */
export const simOf = (chain: any): SimChain => chain;
