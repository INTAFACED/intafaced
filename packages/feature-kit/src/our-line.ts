import { lowerHex } from './hex.js';

type Hex = `0x${string}`;
export interface LineCall {
  readonly to: Hex;
  readonly data: Hex;
}
/** What is asked of a node. Viem's client answers it. */
export interface LineNode {
  getTransactionCount(of: { address: Hex; blockTag: 'latest' | 'pending' }): Promise<number>;
  getBlock(at: { blockTag: 'latest' }): Promise<{ readonly baseFeePerGas: bigint | null }>;
  getTransaction(of: { hash: Hex }): Promise<{
    readonly hash: Hex;
    readonly blockNumber: bigint | null;
    readonly to: Hex | null;
    readonly nonce: number;
    readonly input: Hex;
    readonly gasPrice?: bigint | undefined;
    readonly maxFeePerGas?: bigint | undefined;
    readonly maxPriorityFeePerGas?: bigint | undefined;
  }>;
}
/** One of ours that the network has and that is in no block yet. All of ours stand in one line there, and nothing passes the one in front of it. */
export interface Waiting extends LineCall {
  readonly tx: Hex;
  /** Its place: the network takes one for each number, and never a second. */
  readonly number: number;
  readonly most: bigint;
  readonly tip: bigint;
  /** It offers less than the network asks for now. */
  readonly tooLow: boolean;
  /** It or one in front of it is too low, so it doesn't get in. */
  readonly stuck: boolean;
  /** We know all that stand in front of it. */
  readonly known: boolean;
}
export const isCall = (one: LineCall, { to, data }: LineCall): boolean => one.data === data.toLowerCase() && one.to === to.toLowerCase();

/** Something that was handed in, and with which number, where that is written down. */
export interface Handed {
  readonly tx: Hex;
  readonly number?: number;
}
/** Which of these wait on the network now, the first in line first. It throws while nobody can say. */
export async function waitingOf(node: LineNode, from: Hex, handed: readonly Handed[]): Promise<readonly Waiting[]> {
  if (handed.length === 0) return [];
  const count = (blockTag: 'latest' | 'pending') => node.getTransactionCount({ address: from, blockTag });
  const [next, end, block] = await Promise.all([count('latest'), count('pending'), node.getBlock({ blockTag: 'latest' })]);
  if (end <= next) return [];
  const hashes = new Set(handed.filter(({ number = next }) => number >= next).map((one) => one.tx));
  const found = await Promise.all(
    [...hashes].map((hash) =>
      node.getTransaction({ hash }).catch((err: unknown) => {
        if (err instanceof Error && err.name === 'TransactionNotFoundError') return null;
        throw err;
      }),
    ),
  );
  const fee = block.baseFeePerGas ?? 0n;
  const all = found.flatMap((one): Omit<Waiting, 'stuck' | 'known'>[] => {
    // Behind a gap it waits for one that is lost, and never gets in by itself.
    if (one === null || one.blockNumber !== null || one.to === null || one.nonce < next || one.nonce >= end) return [];
    const [most, tip] = [one.maxFeePerGas ?? one.gasPrice ?? 0n, one.maxPriorityFeePerGas ?? 0n];
    return [{ tx: one.hash, number: one.nonce, to: lowerHex(one.to), data: lowerHex(one.input), most, tip, tooLow: most < fee + tip }];
  });
  all.sort((a, b) => a.number - b.number);
  return all.map((one) => {
    const upTo = all.filter((x) => x.number <= one.number);
    const known = new Set(upTo.map((x) => x.number)).size === one.number - next + 1;
    return { ...one, stuck: upTo.some((x) => x.tooLow), known };
  });
}

interface Fees {
  readonly maxFeePerGas: bigint;
  readonly maxPriorityFeePerGas: bigint;
}
/** What a node asks for at least, before it lets one take the place of another, is a tenth more. */
const raised = (was: bigint): bigint => (was * 9n) / 8n + 1n;
const larger = (a: bigint, b: bigint): bigint => (a > b ? a : b);
/** What ours offers: room for a fee that doubles, and enough to take the place of the one that is there. */
export const feesFor = (now: Fees, there: Pick<Waiting, 'most' | 'tip'> | null): Fees => ({
  maxFeePerGas: larger(now.maxFeePerGas * 2n, there === null ? 0n : raised(there.most)),
  maxPriorityFeePerGas: larger(now.maxPriorityFeePerGas, there === null ? 0n : raised(there.tip)),
});

/** What a service has written down about what it handed in, each with what it is for. */
export interface Noted extends Required<Handed> {
  readonly what: string;
  /** When somebody last asked about it. */
  readonly at: Date;
}
/** `at`: when somebody last asked about what it is for, by whichever of its tries. */
export type NotedWaiting = Waiting & Noted;

/**
 * For a service that raises its fees by itself: the places of its own line in one round. What waits stays where it is. What offers too little gives its place
 * to the same thing with a higher fee, so the network can only ever take one of the two, and nothing is queued behind itself.
 */
export class Places {
  private readonly asked = new Set<string>();
  private read: Promise<readonly NotedWaiting[]> | undefined;
  constructor(
    private readonly node: LineNode,
    private readonly from: Hex,
    private readonly notes: () => Promise<readonly Noted[]>,
  ) {}

  private line(): Promise<readonly NotedWaiting[]> {
    return (this.read ??= (async () => {
      const notes = new Map((await this.notes()).map((one) => [one.tx, one]));
      const last = new Map<string, Date>();
      for (const { what, at } of notes.values()) if (at >= (last.get(what) ?? at)) last.set(what, at);
      const all = await waitingOf(this.node, this.from, [...notes.values()]);
      return all.flatMap((one) => {
        const note = notes.get(one.tx);
        return note === undefined ? [] : [{ ...one, what: note.what, at: last.get(note.what) ?? note.at }];
      });
    })());
  }
  /** Where this waits already. `gives`: it offers too little, so its place is taken. Null: it isn't there, or what is there for it is another call. */
  async of(what: string, call: LineCall): Promise<{ readonly one: NotedWaiting; readonly gives: boolean } | null> {
    this.asked.add(what);
    const its = (await this.line()).filter((one) => one.what === what);
    const low = its.find((one) => one.tooLow);
    if (low !== undefined) return { one: low, gives: true };
    const same = its.find((one) => isCall(one, call));
    return same === undefined ? null : { one: same, gives: false };
  }
  /** The network would refuse it now, so it isn't raised. Then it doesn't hold up the others for long either. */
  letGo(what: string): void {
    this.asked.delete(what);
  }
  /** What holds up everything behind it, and nobody has asked for since then. It was given up, its time is over or it would be refused, so nobody raises it. */
  async forsaken(since: Date): Promise<readonly NotedWaiting[]> {
    return (await this.line()).filter((one) => one.tooLow && one.at < since && !this.asked.has(one.what));
  }
}
