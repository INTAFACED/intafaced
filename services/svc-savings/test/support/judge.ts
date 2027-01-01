import { lowerHex } from '@intafaced/feature-kit';
import { toUnits } from '@intafaced/money-contract';
import type { Overview } from '@intafaced/savings-contract';
import { PRACTICE_POOL_ABI } from '@intafaced/savings-pool';
import { parseAbi, parseAbiItem, type Address, type Hex } from 'viem';
import { USD } from './chain.js';
import type { Line } from './line.js';
import { SHOP, units, type Human, type World } from './world.js';

const MOVED = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const PUT_IN = parseAbiItem(
  'event PutIn(address indexed person, bytes32 indexed run, address indexed pool, uint256 amount, uint256 shares)',
);
const BROUGHT = parseAbiItem(
  'event BroughtBack(address indexed person, bytes32 indexed run, address indexed pool, uint256 amount, uint256 shares)',
);
const USED = parseAbi(['function authorizationState(address, bytes32) view returns (bool)']);

/** Between the last question and the sending lies nothing but the way to the network. */
const JUST_NOW_MS = 2_000;

/** Pools round in their own favour, each time by less than this. */
const ROUNDING = 2n;

/** One time that money went into savings or came back, as the network tells it. */
export interface Went {
  readonly way: 'in' | 'out';
  readonly run: Hex;
  readonly tx: Hex;
  readonly units: bigint;
  /** What the pool gave them for it, or took back. */
  readonly shares: bigint;
  readonly pool: Hex;
  readonly block: bigint;
  readonly hash: Hex;
}
/** What one person was promised by us, kept while their story goes on. */
export interface Told {
  readonly who: Human;
  /**
   * Their account stands still from this moment and this block on. `may`: what was on its way then, which nobody can call back. What was handed in within the
   * same breath had its yes from before, and the rule below asks for that.
   */
  readonly still: { at: number; from: bigint; to: bigint | null; may: ReadonlySet<string> }[];
  /** They opened it again at the first of these moments, and had been told that nothing moves by itself before the second. */
  readonly quiet: { readonly at: number; readonly to: number }[];
  /** They were told that it is off, from this moment on until they switch it on again. */
  readonly off: { readonly at: number; readonly to: number | null }[];
  /** For each payment that money was to come out for: what was to bring it, one for each time they asked. `alone`: they did nothing else meanwhile. */
  readonly came: { readonly moves: Set<string>; readonly alone: boolean }[];
  /** Payments that were promised to somebody, by their number. */
  readonly paid: Map<Hex, { readonly amount: string; readonly diesAt: bigint }>;
}
export const toldOf = (who: Human): Told => ({ who, still: [], quiet: [], off: [], came: [], paid: new Map() });
/**
 * Says what became of a person's money. It asks the network, and holds against it what the page said. None of it comes from how the service works: each rule
 * is something a person would say of their own money.
 */
export class Judge {
  /** What was looked at already, and was a fair exchange. */
  private readonly fair = new Set<string>();
  constructor(
    private readonly w: World,
    /** The contract that moves what somebody signed for. */
    private readonly savings: Address,
    /** Everything the service hands to the network goes over it. */
    private readonly line: Line,
  ) {}

  async went({ who }: Told, toBlock?: bigint): Promise<Went[]> {
    const { read } = this.w.chain;
    const [ins, outs] = await Promise.all(
      [PUT_IN, BROUGHT].map((event) =>
        read.getLogs({
          address: this.savings,
          event,
          args: { person: who.wallet.address },
          strict: true,
          fromBlock: 0n,
          toBlock: toBlock ?? 'latest',
        }),
      ),
    );
    const of = (way: Went['way'], logs: typeof ins = []): Went[] =>
      logs.map(({ args, transactionHash, blockNumber, blockHash }) => ({
        way,
        run: lowerHex(args.run),
        tx: lowerHex(transactionHash),
        units: args.amount,
        shares: args.shares,
        pool: lowerHex(args.pool),
        block: blockNumber,
        hash: blockHash,
      }));
    return [...of('in', ins), ...of('out', outs)].sort((a, b) => Number(a.block - b.block));
  }

  /**
   * What was read of a block, or null. Asked about its newest block while it makes another one, this chain answers with what the other one has. So it counts
   * only when none was made meanwhile, or when the block was an older one all along.
   */
  async of<T>(blockOf: (it: T) => bigint | null, work: () => Promise<T>): Promise<T | null> {
    const newest = async () => (await this.w.chain.read.getBlock()).number;
    for (let tries = 0; tries < 5; tries++) {
      const before = await newest();
      const it = await work();
      const block = blockOf(it);
      if (block === null || before > block || (await newest()) <= block) return it;
    }
    return null;
  }

  /** What went in and came out, and everything that left their wallet or reached it, all as of one block. Null: the network makes them too fast. */
  private async now(told: Told) {
    const { read } = this.w.chain;
    const { address } = told.who.wallet;
    const newest = async () => (await read.getBlock()).hash;
    const moved = (args: { from: Address } | { to: Address }) =>
      read.getLogs({ address: USD, event: MOVED, args, strict: true, fromBlock: 0n });
    for (let tries = 0; tries < 20; tries++) {
      const before = await newest();
      const [all, left, back] = await Promise.all([this.went(told), moved({ from: address }), moved({ to: address })]);
      if ((await newest()) === before) return { all, left, back };
    }
    return null;
  }

  /** At any moment, whatever is on its way. `isSure`: whether what the page says is surely of the block that it names. */
  async always(told: Told, seen: Overview, isSure = true): Promise<string[]> {
    const wrong: string[] = [];
    const { who } = told;
    const now = await this.now(told);
    if (now === null) return [];
    const { all, left, back } = now;
    // "It went in once."
    const runs = new Set(all.map((one) => `${one.way} ${one.run}`));
    if (runs.size !== all.length) wrong.push('the same move went out twice');
    const byTx = new Map(seen.moves.flatMap((move) => (move.transaction ? [[lowerHex(move.transaction.hash), move] as const] : [])));
    // "I asked once, and it came once", however often the question had to be sent.
    const forMe = all.flatMap((one) => (one.way === 'out' ? [byTx.get(one.tx)] : [])).filter((move) => move?.because === 'payment');
    const asked = told.came.reduce((sum, { moves }) => sum + moves.size, 0);
    if (forMe.length > asked) wrong.push(`money came back ${forMe.length} times, and they asked ${asked} times`);
    // "They said that it won't come, so I asked again" is once as well.
    for (const { moves, alone } of told.came)
      if (alone && forMe.filter((move) => move !== undefined && moves.has(move.id)).length > 1)
        wrong.push(`money came back twice for one payment, which they had been told no about before`);
    // "Nothing leaves my wallet but what I pay and what I save."
    for (const { args, transactionHash } of left) {
      const to = lowerHex(args.to);
      if (to === SHOP) continue;
      const mine = all.find((one) => one.tx === lowerHex(transactionHash) && one.way === 'in');
      if (to !== this.savings || mine?.units !== args.value) wrong.push(`$${Number(args.value) / 1e6} left the wallet for ${to}`);
    }
    // "What comes out of my savings comes to me."
    for (const one of all.filter((x) => x.way === 'out')) {
      const same = back.filter((x) => lowerHex(x.transactionHash) === one.tx);
      if (same.length !== 1 || same[0]?.args.value !== one.units)
        wrong.push(`${one.units} came out of savings, and didn't reach their wallet`);
    }
    // "I froze it, so nothing moves by itself."
    const handedBy = (tx: string, by: number) => this.line.handed.some((one) => lowerHex(one.tx) === tx && one.at <= by);
    for (const { at, from, to, may } of told.still)
      for (const one of all) {
        if (one.block <= from || (to !== null && one.block > to)) continue;
        const move = byTx.get(one.tx);
        // One in a block that is newer than what the page saw is judged the next time.
        if (move === undefined || move.because !== 'level' || may.has(move.id) || handedBy(one.tx, at + JUST_NOW_MS)) continue;
        wrong.push(`${one.units} went ${one.way} by itself in block ${one.block}, and everything was frozen from block ${from} on`);
      }
    // "I switched it off, so from then on nothing goes in." Not even to come back again.
    for (const { at, to } of told.off)
      for (const one of this.line.handed)
        if (
          one.way === 'in' &&
          lowerHex(one.who) === lowerHex(who.wallet.address) &&
          one.at > at + JUST_NOW_MS &&
          (to === null || one.at < to)
        )
          wrong.push(`something was sent in ${one.at - at} ms after they were told that it is off`);
    // "And nobody even tries." Whoever hands something in has just heard that the account is open.
    const open = this.w.identity.saidOpen.filter((one) => one.userId === who.id);
    for (const one of this.line.handed.filter((x) => lowerHex(x.who) === lowerHex(who.wallet.address))) {
      // One that a payment had handed in and that landed late counts for what took over its number afterwards. Nobody had to ask for that one.
      const move = byTx.get(lowerHex(one.tx));
      const isByItself = one.way === 'in' || (move?.because === 'level' && Date.parse(move.at) <= one.at);
      if (isByItself && !open.some(({ at }) => at <= one.at && at > one.at - JUST_NOW_MS))
        wrong.push(`something was sent ${one.way} by itself, and nobody had just said that the account isn't frozen`);
      // "I froze it because somebody empties my wallet. Give me time to look."
      const early = isByItself ? told.quiet.find(({ at, to }) => one.at >= at && one.at < to) : undefined;
      if (early) wrong.push(`something was sent ${one.way} by itself ${one.at - early.at} ms after they opened the account again`);
    }
    return isSure ? [...wrong, ...(await this.page(told, seen))] : wrong;
  }

  /** "What the page says is what there is." At the block that the page itself names. */
  private async page(told: Told, seen: Overview): Promise<string[]> {
    if (seen.asOf === null || seen.savings === null) return [];
    const wrong: string[] = [];
    const { read } = this.w.chain;
    const blockNumber = BigInt(seen.asOf.block);
    const [, pool] = seen.at;
    if (pool === undefined) return [];
    const { address } = told.who.wallet;
    const block = await read.getBlock({ blockNumber }).catch(() => null);
    // Blocks that were replaced meanwhile are of another story than the page's.
    if (block === null || Number(block.timestamp) * 1_000 !== Date.parse(seen.asOf.at)) return [];
    const it = { address: lowerHex(pool), abi: PRACTICE_POOL_ABI, blockHash: block.hash } as const;
    const reads = async (): Promise<{ worth: bigint; pays: bigint; shares: bigint }> => {
      if ((await read.getCode({ address: it.address, blockHash: block.hash })) === undefined) return { worth: 0n, pays: 0n, shares: 0n };
      const shares = await read.readContract({ ...it, functionName: 'balanceOf', args: [address] });
      const [worth, pays] = await Promise.all([
        read.readContract({ ...it, functionName: 'convertToAssets', args: [shares] }),
        read.readContract({ ...it, functionName: 'maxWithdraw', args: [address] }),
      ]);
      return { worth, pays, shares };
    };
    // Null as well when the network has replaced that block since.
    const is = await this.of(() => blockNumber, reads).catch(() => null);
    if (is === null) return [];
    const { worth, canLeaveNow, earned, putIn, takenOut } = seen.savings;
    const all = await this.went(told, blockNumber);
    if ((await read.getBlock({ blockNumber })).hash !== block.hash) return [];
    const sum = (way: Went['way']) => all.filter((one) => one.way === way).reduce((total, one) => total + one.units, 0n);
    if (units(worth) !== is.worth) wrong.push(`the page says $${worth} in savings, and there is ${is.worth}`);
    if (units(canLeaveNow) > is.pays) wrong.push(`the page says that $${canLeaveNow} can come back, and the pool pays ${is.pays}`);
    if (units(putIn) !== sum('in')) wrong.push(`the page says that $${putIn} went in, and it was ${sum('in')}`);
    if (units(takenOut) !== sum('out')) wrong.push(`the page says that $${takenOut} came out, and it was ${sum('out')}`);
    if (earned !== null && units(earned) !== is.worth + sum('out') - sum('in'))
      wrong.push(`the page says that it earned $${earned}, and it was ${is.worth + sum('out') - sum('in')}`);
    // "What went in and hasn't come back is still mine." The page and the pool ask the same place, and could both say that nothing is there.
    const here = all.filter((one) => one.pool === it.address);
    const mine = here.reduce((total, one) => (one.way === 'in' ? total + one.shares : total - one.shares), 0n);
    if (mine !== is.shares) wrong.push(`${mine} shares went in and didn't come back, and ${is.shares} are theirs`);
    const isFair = await Promise.all(here.map((one) => this.isFair(one)));
    for (const one of here.filter((_, i) => !isFair[i]))
      wrong.push(`${one.units} went ${one.way} for ${one.shares} shares, which isn't what they were worth`);
    return wrong;
  }

  /**
   * "Up to what the pool itself won or lost": the exchange took nothing. What a share is worth can change within the block, so the price before it or the one
   * after it has to fit. True as well where nobody can say any more, because the network has taken that block back.
   */
  private async isFair(one: Went): Promise<boolean> {
    const { read } = this.w.chain;
    const name = `${one.hash} ${one.tx} ${one.run}`;
    if (this.fair.has(name)) return true;
    const worthAt = async (blockHash: Hex): Promise<bigint | null> => {
      const at = { address: one.pool, blockHash };
      if ((await read.getCode(at)) === undefined) return null;
      return read.readContract({ ...at, abi: PRACTICE_POOL_ABI, functionName: 'convertToAssets', args: [one.shares] });
    };
    const looked = async (): Promise<boolean> => {
      const { parentHash } = await read.getBlock({ blockHash: one.hash });
      const all = (await Promise.all([parentHash, one.hash].map(worthAt))).filter((worth) => worth !== null);
      if (all.some((worth) => (one.way === 'in' ? worth + ROUNDING >= one.units : worth <= one.units + ROUNDING))) return true;
      // With a loss in the same block, neither the price before it nor the one after it has to be the one they got.
      const lost = await read.getContractEvents({ address: one.pool, abi: PRACTICE_POOL_ABI, eventName: 'LoanLost', blockHash: one.hash });
      return lost.length > 0;
    };
    const is = await looked().catch(() => null);
    if (is) this.fair.add(name);
    return is ?? true;
  }

  /**
   * `misses`: so much of what was promised to somebody is nowhere any more, neither in the wallet nor inside. Below zero: it is all there, and more. `lost`:
   * their own part of the loans that their pool lost. Null: nobody can say. Whoever reads a red story sees by it whether the money is gone or was left inside.
   */
  async missing({ who, paid }: Told, seen: Overview): Promise<{ readonly misses: bigint; readonly lost: bigint } | null> {
    const { read, has, used } = this.w.chain;
    const [, pool] = seen.at;
    if (pool === undefined) return null;
    const { address } = who.wallet;
    const it = { address: lowerHex(pool), abi: PRACTICE_POOL_ABI } as const;
    const sum = (all: readonly bigint[]) => all.reduce((a, b) => a + b, 0n);
    const all = async () => {
      const { number, hash: blockHash } = await read.getBlock();
      const [shares, inWallet, owed, loans] = await Promise.all([
        read.readContract({ ...it, functionName: 'balanceOf', args: [address], blockHash }),
        has(address),
        Promise.all([...paid].map(async ([nonce, { amount }]) => ((await used(address, nonce)) ? 0n : toUnits(amount)))),
        read.getContractEvents({ ...it, eventName: 'LoanLost', strict: true, fromBlock: 0n, toBlock: number }),
      ]);
      const worth = await read.readContract({ ...it, functionName: 'convertToAssets', args: [shares], blockHash });
      // A loss takes as much from every share, and changes the number of none.
      const parts = loans.map(async ({ args, blockHash: then }) => {
        const [own, every] = await Promise.all([
          read.readContract({ ...it, functionName: 'balanceOf', args: [address], blockHash: then }),
          read.readContract({ ...it, functionName: 'totalSupply', blockHash: then }),
        ]);
        return every === 0n ? 0n : (args.amount * own) / every;
      });
      return { number, misses: sum(owed) - inWallet - worth, lost: sum(await Promise.all(parts)) };
    };
    return this.of(({ number }) => number, all);
  }

  /** Once the weather is calm and nothing is on its way. */
  async atRest(told: Told, seen: Overview): Promise<string[]> {
    const wrong = await this.always(told, seen);
    const { who } = told;
    const { chain } = this.w;
    const has = await chain.has(who.wallet.address);
    // Promised, and never collected: it stays laid aside until its time is over.
    let promised = 0n;
    for (const [nonce, { amount }] of told.paid)
      if (
        !(await chain.read.readContract({ address: USD, abi: USED, functionName: 'authorizationState', args: [who.wallet.address, nonce] }))
      )
        promised += toUnits(amount);
    const free = has > promised ? has - promised : 0n;
    if (seen.free === null || units(seen.free) !== free) wrong.push(`the page says $${seen.free} is free, and it is ${free}`);
    if (seen.savings === null || seen.asOf === null) return [...wrong, 'nobody can say what is in savings, and the network is there'];
    const inside = units(seen.savings.worth);
    if (seen.state === 'off' && inside > 0n) wrong.push(`it is off, and ${inside} is still inside`);
    if (seen.state === 'on' && seen.plan !== null) {
      const [keep, most, least] = [toUnits(seen.plan.keep), toUnits(seen.plan.most), toUnits(seen.offers.leastMove)];
      // "What I don't need for now earns", and "so much stays ready".
      if (free >= keep + least && inside + inside / 1_000n + least <= most)
        wrong.push(`${free} lies in the wallet, ${keep} should, and nothing goes in`);
      // Only once it is well below, so that no small payment brings a move of its own.
      if (free * 2n < keep && keep - free >= least && inside >= least)
        wrong.push(`only ${free} lies in the wallet, ${keep} should, and ${inside} is inside`);
    }
    const all = await this.went(told);
    const done = seen.moves.filter((move) => move.state === 'done' || move.state === 'arrived').length;
    if (seen.moves.length < 50 && done !== all.length) wrong.push(`the page lists ${done} moves, and there were ${all.length}`);
    return wrong;
  }
}
