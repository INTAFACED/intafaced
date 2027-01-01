import { createHash } from 'node:crypto';
import {
  encodeErrorResult,
  parseAbi,
  parseTransaction,
  keccak256,
  recoverTransactionAddress,
  toHex,
  type Address,
  type Hex,
  type TransactionSerialized,
} from 'viem';
import { bloomOf, NO_BLOOM } from './bloom.js';
import { Dice } from './dice.js';
import { BLOCK_HASHES, blockHashes } from './block-hashes.js';
import { lowerHex as lower, sure } from '@intafaced/feature-kit';

export { lowerHex as lower } from '@intafaced/feature-kit';
export const NOBODY: Address = '0x0000000000000000000000000000000000000000';

const NOTHING: Hex = '0x';
const NO_PARENT: Hex = `0x${'00'.repeat(32)}`;
/** What stands under a contract's address was made by that contract itself, by its `start` or its `copy`: nobody else writes there. */
const madeBy = <S>(_contract: Contract<S>, state: unknown): state is S => state !== undefined;

/** Only for what `parseTransaction` has read: that throws at anything else. */
const isSigned = (raw: Hex): raw is TransactionSerialized => raw.length > 4;

/** A contract said no. */
export class Reverted extends Error {
  constructor(
    readonly reason: string | null,
    readonly data: Hex = reason === null
      ? '0x'
      : encodeErrorResult({ abi: parseAbi(['error Error(string reason)']), errorName: 'Error', args: [reason] }),
  ) {
    super(reason ?? 'execution reverted');
  }
}

export interface Log {
  readonly address: Address;
  readonly topics: readonly Hex[];
  readonly data: Hex;
}
/** One call to a contract, and what it may do. */
export interface Call {
  readonly from: Address;
  readonly to: Address;
  readonly data: Hex;
  readonly value: bigint;
  /** Of the block it runs in. */
  readonly number: number;
  readonly time: bigint;
  log(topics: readonly Hex[], data?: Hex): void;
  /** Calls another contract, as this one. Throws `Reverted` when that says no. */
  call(to: Address, data: Hex): Promise<Hex>;
  /** Whether there is a contract at this address. */
  isContract(address: Address): boolean;
  /** The hash of an earlier block of the same branch. */
  hashOf(number: number): Hex | null;
}
/**
 * A contract that a feature brings along. `S` is what it remembers. It is copied before it is changed, so every block keeps its own.
 */
export interface Contract<S> {
  readonly address: Address;
  /** What `eth_getCode` says. Any text of hex digits will do. */
  readonly code?: Hex;
  /** The block it came with: before that nobody finds anything at its address. It has always been there if nothing is said. */
  since?: number;
  start(): S;
  copy(state: S): S;
  /** Answers with the bytes that the real contract would return, or throws `Reverted`. */
  run(call: Call, state: S): Promise<Hex> | Hex;
  /** For contracts whose storage is read directly. */
  storage?(slot: Hex, state: S): Hex;
}

export interface Transaction {
  readonly hash: Hex;
  readonly from: Address;
  readonly to: Address | null;
  readonly nonce: number;
  readonly data: Hex;
  readonly value: bigint;
  readonly gas: bigint;
  readonly fee: bigint;
  readonly tip: bigint;
}
export interface Mined {
  readonly tx: Transaction;
  readonly ok: boolean;
  readonly logs: readonly Log[];
  /** The place of its first log in the block. */
  readonly firstLog: number;
  readonly index: number;
}
interface State {
  /** Nothing changes one from outside a transaction, but for `always`. */
  readonly contracts: Map<Address, unknown>;
  readonly counts: ReadonlyMap<Address, number>;
}
export interface Block {
  readonly number: number;
  readonly hash: Hex;
  readonly parent: Hex;
  /** Milliseconds. What a node shows are whole seconds, so on a fast network several blocks have the same time. */
  readonly ms: number;
  readonly mined: readonly Mined[];
  readonly state: State;
  readonly bloom: Hex;
  readonly branch: Branch;
}
export const secondOf = (block: Block): number => Math.floor(block.ms / 1000);

/** Blocks one after the other. It begins on another branch, and shares everything before that. */
export class Branch {
  readonly own: Block[] = [];
  constructor(
    readonly name: string,
    readonly base: Branch | null,
    /** The number of the first block that is only on this one. */
    readonly fork: number,
  ) {}
  get(number: number): Block | undefined {
    return number < this.fork ? this.base?.get(number) : this.own[number - this.fork];
  }
  get top(): number {
    return this.fork + this.own.length - 1;
  }
  get newest(): Block {
    return sure(this.get(this.top));
  }
  has = (block: Block): boolean => this.get(block.number) === block;
}

/**
 * How often a network makes a block, and how far its final one is behind. Read from the public test networks on 23 December 2026: Base
 * Sepolia about five blocks a second and 874 to 1,284 seconds, Arbitrum Sepolia about four and 1,050 to 1,198, Ethereum Sepolia one in
 * twelve seconds and 840 to 1,152.
 */
export const SPEEDS = {
  ethereum: { blockMs: 12_000, finalSeconds: 900 },
  base: { blockMs: 200, finalSeconds: 900 },
  arbitrum: { blockMs: 250, finalSeconds: 1_100 },
  /** For tests in which the speed is not the point: few blocks, final soon. */
  brisk: { blockMs: 2_000, finalSeconds: 28 },
} as const;
export interface Speed {
  readonly blockMs: number;
  readonly finalSeconds: number;
}

export interface WorldOptions {
  readonly chainId: number;
  readonly speed?: keyof typeof SPEEDS | Speed;
  readonly seed?: number | string;
  /** The second at which it begins. */
  readonly start?: number;
}
export interface Replacement {
  /** How many of the newest blocks. `upTo`: as many of them as can still be replaced by the time it happens, and maybe none. */
  readonly blocks: number | { readonly upTo: number };
  /** What was in them: waits for a block again, is forgotten, or each with this chance. */
  readonly keep?: 'all' | 'none' | number;
  /** Whether the branch that is left goes on growing, with nothing in it. */
  readonly leftGrows?: boolean;
  /** Also below the final block. No real network does that. */
  readonly evenFinal?: boolean;
}

/** What really happens on the network. No service of ours ever sees this: they ask a `Provider`. */
export class World {
  readonly chainId: number;
  readonly speed: Speed;
  readonly dice: Dice;
  /** The branch that wins. */
  chain = new Branch('0', null, 0);
  /** Branches that the network has left, the latest first, and which of them still grow. */
  readonly left: Branch[] = [];
  private readonly growing = new Set<Branch>();
  /** Transactions that wait for a block. */
  readonly pool: Transaction[] = [];
  /** No transaction gets into a block. */
  full = false;
  /** Answers calls without an address: code that is only sent along to look something up. Gets what every contract remembers. */
  codeOnly: ((data: Hex, contracts: ReadonlyMap<Address, unknown>) => Hex) | null = null;
  /** Hears what time a block will have, before anybody can see that block. For whoever keeps the clocks of a story. */
  onTime: ((ms: number) => void) | null = null;
  private readonly contracts = new Map<Address, Contract<unknown>>();
  private readonly byHash = new Map<Hex, Block>();
  private readonly inBlocks = new Map<Hex, Block[]>();
  private finalAt = 0;
  private clock: number;
  private branches = 0;
  private outside = 0;
  /** Two that make blocks at the same time would mix them up. */
  private last: Promise<unknown> = Promise.resolve();

  constructor(options: WorldOptions) {
    this.chainId = options.chainId;
    this.speed = typeof options.speed === 'object' ? options.speed : SPEEDS[options.speed ?? 'brisk'];
    this.dice = new Dice(options.seed ?? 1);
    this.clock = (options.start ?? 1_800_000_000) * 1000;
    this.put(this.chain, { ms: this.clock, state: { contracts: new Map(), counts: new Map() }, mined: [] });
    this.add(blockHashes);
  }

  // ------------------------------------------------------------------ setting up

  /** Puts a contract on the network, as if it had always been there. */
  add<S, C extends Contract<S>>(contract: C & Contract<S>): C {
    const address = lower(contract.address);
    if (this.contracts.has(address)) throw new Error(`there is a contract at ${address} already`);
    this.contracts.set(address, contract);
    return contract;
  }
  /** What stood at an address as of a block, by now if none is given. */
  contractAt = (address: Address, number = Infinity): Contract<unknown> | undefined => {
    const contract = this.contracts.get(lower(address));
    return contract === undefined || number < (contract.since ?? 0) ? undefined : contract;
  };
  /** What a contract remembers as of a block, the newest one if none is given. */
  stateOf<S>(contract: Contract<S>, block: Block = this.newest): S {
    const state = block.state.contracts.get(lower(contract.address));
    return madeBy(contract, state) ? state : contract.start();
  }
  /**
   * Changes what a contract remembers, in every block there is: money or a setting from outside, there whatever is replaced. Not for what
   * a transaction does.
   */
  always<S>(contract: Contract<S>, change: (state: S) => void): void {
    const address = lower(contract.address);
    const done = new Map<unknown, S>();
    const fresh = () => {
      const s = contract.start();
      change(s);
      return s;
    };
    let empty: S | null = null;
    // Blocks in which only a number was used up share what the contracts remember, and each of those changes once.
    const maps = new Set([...this.byHash.values()].map((b) => b.state.contracts));
    for (const map of maps) {
      const old = map.get(address);
      if (!madeBy(contract, old)) {
        empty ??= fresh();
        map.set(address, empty);
        continue;
      }
      let now = done.get(old);
      if (now === undefined) {
        now = contract.copy(old);
        change(now);
        done.set(old, now);
      }
      map.set(address, now);
    }
  }

  // ------------------------------------------------------------------ time and blocks

  get newest(): Block {
    return this.chain.newest;
  }
  /** The network's clock. */
  get ms(): number {
    return this.clock;
  }
  get seconds(): number {
    return Math.floor(this.clock / 1000);
  }
  /** The newest block that the network can no longer replace. */
  get final(): Block {
    const { finalSeconds } = this.speed;
    const limit = this.newest.ms - finalSeconds * 1000;
    while (this.finalAt < this.chain.top && sure(this.chain.get(this.finalAt + 1)).ms <= limit) this.finalAt++;
    return sure(this.chain.get(this.finalAt));
  }

  /** How many of the newest blocks can still be replaced. */
  get replaceable(): number {
    return this.chain.top - this.final.number;
  }

  private alone<T>(work: () => Promise<T>): Promise<T> {
    const now = this.last.then(work, work);
    this.last = now.catch(() => undefined);
    return now;
  }

  /** So much time passes, and the network makes its blocks. */
  pass(seconds: number): Promise<void> {
    return this.alone(async () => {
      const until = this.clock + seconds * 1000;
      while (this.newest.ms + this.speed.blockMs <= until) {
        this.clock = this.newest.ms + this.speed.blockMs;
        await this.make(this.clock);
      }
      this.clock = until;
      void this.final;
    });
  }
  /** Each time that went by at once, in the network's seconds. Whoever hasn't looked since still has the time before it. */
  readonly jumps: { readonly from: number; readonly to: number }[] = [];
  /** The network makes no block for so long, and then one. A day costs nothing this way, where `pass` would make every block of it. */
  jump(seconds: number): Promise<void> {
    return this.alone(async () => {
      const from = this.seconds;
      this.clock += seconds * 1000;
      this.jumps.push({ from, to: this.seconds });
      await this.make(this.clock);
      void this.final;
    });
  }
  /** So many blocks, at the network's own pace. */
  async blocks(count = 1): Promise<void> {
    await this.pass((this.newest.ms + count * this.speed.blockMs - this.clock) / 1000);
  }

  private async make(ms: number): Promise<void> {
    this.onTime?.(ms);
    const before = this.newest;
    const mined: Mined[] = [];
    let { state } = before;
    if (!this.full && this.pool.length > 0) {
      const counts = new Map(state.counts);
      let logs = 0;
      for (;;) {
        const at = this.pool.findIndex((t) => t.nonce === (counts.get(t.from) ?? 0));
        if (at < 0) break;
        const tx = sure(this.pool.splice(at, 1)[0]);
        const done = await this.run(state, { tx, number: before.number + 1, time: BigInt(Math.floor(ms / 1000)), branch: this.chain });
        counts.set(tx.from, tx.nonce + 1);
        state = { contracts: done.contracts, counts };
        mined.push({ tx, ok: done.refused === null, logs: done.logs, firstLog: logs, index: mined.length });
        logs += done.logs.length;
      }
      for (let i = this.pool.length - 1; i >= 0; i--)
        if (sure(this.pool[i]).nonce < (counts.get(sure(this.pool[i]).from) ?? 0)) this.pool.splice(i, 1);
    }
    this.put(this.chain, { ms, state, mined });
    for (const branch of this.growing) this.put(branch, { ms, state: branch.newest.state, mined: [] });
  }

  private put(branch: Branch, { ms, state, mined }: { ms: number; state: State; mined: readonly Mined[] }): void {
    const before = branch.top >= 0 ? branch.newest : null;
    const number = before ? before.number + 1 : 0;
    const parent = before?.hash ?? NO_PARENT;
    const hash: Hex = `0x${createHash('sha256')
      .update(`${this.chainId}|${branch.name}|${number}|${ms}|${parent}|${mined.map((m) => m.tx.hash).join()}`)
      .digest('hex')}`;
    const bloom = mined.length === 0 ? NO_BLOOM : bloomOf(mined.flatMap((m) => m.logs));
    const block: Block = { number, hash, parent, ms, mined, state, bloom, branch };
    branch.own.push(block);
    this.byHash.set(hash, block);
    for (const m of mined) this.inBlocks.set(m.tx.hash, [...(this.inBlocks.get(m.tx.hash) ?? []), block]);
  }

  /** Runs a transaction or a question on a state. What is refused changes nothing. */
  async run(
    state: State,
    { tx, number, time, branch }: { tx: Pick<Transaction, 'from' | 'to' | 'data' | 'value'>; number: number; time: bigint; branch: Branch },
  ): Promise<{ contracts: Map<Address, unknown>; logs: Log[]; answer: Hex; refused: Reverted | null }> {
    const attempt = async (
      from: Address,
      { to, data, value, base }: { to: Address | null; data: Hex; value: bigint; base: ReadonlyMap<Address, unknown> },
    ) => {
      const contracts = new Map(base);
      const touched = new Set<Address>();
      const logs: Log[] = [];
      const contract = to === null ? undefined : this.contractAt(to, number);
      if (to === null) return { contracts, logs, answer: this.codeOnly?.(data, contracts) ?? NOTHING };
      if (contract === undefined) return { contracts, logs, answer: NOTHING };
      const mine = () => {
        if (!touched.has(to)) {
          touched.add(to);
          const had = contracts.get(to);
          contracts.set(to, had === undefined ? contract.start() : contract.copy(had));
        }
        return contracts.get(to);
      };
      const call: Call = {
        from,
        to,
        data,
        value,
        number,
        time,
        log: (topics, what = '0x') => void logs.push({ address: to, topics: topics.map(lower), data: what }),
        call: async (other, input) => {
          const inner = await attempt(to, { to: lower(other), data: input, value: 0n, base: contracts });
          for (const [address, s] of inner.contracts) contracts.set(address, s);
          logs.push(...inner.logs);
          return inner.answer;
        },
        isContract: (address) => this.contractAt(address, number) !== undefined,
        hashOf: (n) => branch.get(n)?.hash ?? null,
      };
      const answer = await contract.run(call, mine());
      return { contracts, logs, answer };
    };
    try {
      return {
        ...(await attempt(lower(tx.from), { to: tx.to && lower(tx.to), data: tx.data, value: tx.value, base: state.contracts })),
        refused: null,
      };
    } catch (err) {
      if (!(err instanceof Reverted)) throw err;
      return { contracts: state.contracts, logs: [], answer: err.data, refused: err };
    }
  }

  /**
   * The newest blocks are replaced by as many others. The branch that is left stays in `left`: a node may go on showing it.
   */
  replace(what: Replacement): Promise<Branch> {
    return this.alone(async () => {
      const { chain } = this;
      const blocks = typeof what.blocks === 'number' ? what.blocks : Math.min(what.blocks.upTo, this.replaceable);
      if (blocks < 1) return chain;
      const fork = Math.max(1, chain.top - blocks + 1);
      if (fork <= this.final.number && !what.evenFinal)
        throw new Error(`block ${fork} is final: a network does not replace it. Say \`evenFinal\` if you mean it`);
      this.finalAt = Math.min(this.finalAt, fork - 1);
      const next = new Branch(String(++this.branches), chain, fork);
      this.left.unshift(chain);
      if (what.leftGrows) this.growing.add(chain);
      this.chain = next;
      const again: Transaction[] = [];
      const times: number[] = [];
      for (let n = fork; n <= chain.top; n++) {
        const block = sure(chain.get(n));
        times.push(block.ms);
        for (const { tx } of block.mined)
          if (what.keep === undefined || what.keep === 'all' || (typeof what.keep === 'number' && this.dice.chance(what.keep)))
            again.push(tx);
      }
      this.pool.unshift(...again);
      // The same times, other blocks. The branch that was left does not grow for them.
      const grew = [...this.growing];
      this.growing.clear();
      for (const ms of times) await this.make(ms);
      for (const branch of grew) this.growing.add(branch);
      return chain;
    });
  }
  /** The branch that was left last wins after all. */
  otherWins(): Promise<void> {
    return this.alone(async () => {
      const [back] = this.left;
      if (!back) throw new Error('there is no other branch');
      if (this.chain.fork <= this.final.number) throw new Error('the present branch has final blocks of its own');
      const now = this.chain;
      const mine = now.own.flatMap((b) => b.mined.map((m) => m.tx));
      this.left[0] = now;
      this.growing.delete(back);
      this.chain = back;
      const inside = new Set(back.own.flatMap((b) => b.mined.map((m) => m.tx.hash)));
      this.pool.unshift(...mine.filter((tx) => !inside.has(tx.hash)));
      for (let i = this.pool.length - 1; i >= 0; i--) if (inside.has(sure(this.pool[i]).hash)) this.pool.splice(i, 1);
      while (this.newest.ms + this.speed.blockMs <= this.clock) await this.make(this.newest.ms + this.speed.blockMs);
    });
  }
  /** A left branch stops growing. */
  stopGrowing(branch: Branch): void {
    this.growing.delete(branch);
  }

  // ------------------------------------------------------------------ people

  /** How many transactions an account has sent, those that wait included. */
  countOf = (address: Address): number => {
    const from = lower(address);
    let count = this.newest.state.counts.get(from) ?? 0;
    while (this.pool.some((t) => t.from === from && t.nonce === count)) count++;
    return count;
  };
  /** Somebody sends this from an account of their own. It waits for a block. Nobody has to sign it. */
  send(what: { from: Address; to: Address; data?: Hex; value?: bigint }): Hex {
    const from = lower(what.from);
    const nonce = this.countOf(from);
    const hash = keccak256(toHex(`outside ${this.chainId} ${from} ${nonce} ${this.outside++}`));
    this.pool.push({
      hash,
      from,
      to: lower(what.to),
      nonce,
      data: what.data ?? '0x',
      value: what.value ?? 0n,
      gas: 1_000_000n,
      fee: 10n ** 9n,
      tip: 10n ** 6n,
    });
    return hash;
  }
  /** A signed transaction, as a node takes it. Throws what a node says. `heard`: whether the others ever hear of it. */
  async sendRaw(raw: Hex, heard = true): Promise<Hex> {
    const t = parseTransaction(raw);
    if (!isSigned(raw)) throw new Error('rlp: value size exceeds available input length');
    const from = lower(await recoverTransactionAddress({ serializedTransaction: raw }));
    const hash = keccak256(raw);
    if (t.chainId !== undefined && t.chainId !== this.chainId) throw new Error('invalid chain id for signer');
    const nonce = t.nonce ?? 0;
    const fee = t.maxFeePerGas ?? t.gasPrice ?? 0n;
    const tip = t.maxPriorityFeePerGas ?? fee;
    const old = this.pool.findIndex((x) => x.from === from && x.nonce === nonce);
    if (old >= 0 && sure(this.pool[old]).hash === hash) throw new Error('already known');
    if (nonce < (this.newest.state.counts.get(from) ?? 0)) throw new Error('nonce too low');
    if (old >= 0 && (fee * 10n < sure(this.pool[old]).fee * 11n || tip * 10n < sure(this.pool[old]).tip * 11n))
      throw new Error('replacement transaction underpriced');
    if (!heard) return hash;
    if (old >= 0) this.pool.splice(old, 1);
    this.pool.push({
      hash,
      from,
      to: t.to ? lower(t.to) : null,
      nonce,
      data: t.data ?? '0x',
      value: t.value ?? 0n,
      gas: t.gas ?? 21_000n,
      fee,
      tip,
    });
    return hash;
  }

  // ------------------------------------------------------------------ the judge

  block = (hash: Hex): Block | undefined => this.byHash.get(hash);
  /** Every block that ever held a transaction, on whichever branch. */
  blocksWith = (hash: Hex): readonly Block[] => this.inBlocks.get(hash) ?? [];
  /** Where a transaction is on the branch that wins, and what became of it. Null when it is in no block. */
  where(hash: Hex): { block: Block; mined: Mined; final: boolean } | null {
    const block = this.blocksWith(hash).findLast((b) => this.chain.has(b));
    if (!block) return null;
    return { block, mined: sure(block.mined.find((m) => m.tx.hash === hash)), final: block.number <= this.final.number };
  }
  /** Everything that happened on the branch that wins, the oldest first. */
  *happened(from = 0): Generator<{ block: Block; mined: Mined }> {
    // Only blocks in which something is: there can be hundreds of thousands.
    const blocks = new Set([...this.inBlocks.values()].flat().filter((b) => b.number >= from && this.chain.has(b)));
    for (const block of [...blocks].sort((a, b) => a.number - b.number)) for (const mined of block.mined) yield { block, mined };
  }
}
export { BLOCK_HASHES };
