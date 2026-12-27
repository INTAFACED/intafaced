import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { formatAmount, parseAmount } from '@intafaced/money-math';
import type { Problem } from '@intafaced/payout-desk-contract';
import { getAddress, type Address } from 'viem';
import { checkList, personKey, readList, type CheckedList, type Known, type ReadLine } from '../../src/domain/list.js';
import { dice, write, type Dice } from './lists.js';

/**
 * Very many random lists, on all processors. They are the lists of one row of dice, and where one starts depends on all before it. So one
 * thread goes ahead and only finds out where each piece starts, without the checksums that take most of the time. The others make the lists
 * of a piece from there, whole, and look at what is read. Nothing in here decides whether a test passes: the tests do.
 */

/** What would be paid, or null when the list is refused, as a whole or for one line. */
function paid(csv: string): string[] | null {
  try {
    const lines = readList({ csv });
    return lines.every((l) => l.address !== null && l.amount !== null) ? lines.map((l) => `${l.address} ${formatAmount(l.amount!)}`) : null;
  } catch {
    return null;
  }
}

/** "Change the list" puts the list into the box. Somebody who presses "Replace the list" without touching it has to get the same list. */
interface Seen {
  lines: Array<{ line: number; name: string | null; reference: string | null; address: string; amount: string }>;
  problems: Problem[];
}
// Two folders up is the service, from here and from where `start` puts this file.
export const page: { csvOf: (p: Seen) => string } = await import(new URL('../../page/csv.js', import.meta.url).href);
/** As the desk shows it. */
export const view = (lines: readonly ReadLine[], problems: Problem[]): Seen => ({
  problems,
  lines: lines.map((l) => ({
    line: l.line,
    name: l.name,
    reference: l.reference,
    address: l.address === null ? l.addressText : getAddress(l.address),
    amount: l.amount === null ? l.amountText : formatAmount(l.amount),
  })),
});
const plain = (lines: readonly ReadLine[]) => lines.map((l) => [l.line, l.name, l.reference, l.address, l.amount]);

/** Of everything that a warning can come from, something for some of the people. */
export function surroundings(d: Dice, lines: readonly ReadLine[]): Known {
  const some = () => lines.filter((l) => l.address !== null && l.amount !== null && d.chance(0.2));
  return {
    firmWallet: `0x${'f1'.repeat(20)}`,
    contract: `0x${'de'.repeat(20)}`,
    maxPeople: 400,
    maxPerPerson: parseAmount('1000000000'),
    maxPerPayout: parseAmount('1000000000'),
    blocked: new Set(),
    contracts: new Set(some().map((l) => l.address!)),
    takenReferences: new Map(),
    earlier: new Map(some().map((l) => [personKey(l.address!, l.amount!), { title: 'November', amount: '1', paidAt: null }])),
    paidForThis: new Map(),
    lately: new Map(),
    open: new Map(some().map((l) => [l.address!, [{ title: 'December', name: 'Ada', amount: parseAmount('1.5') }]])),
    alone: null,
    sameListAs: () => (d.chance(0.2) ? 'October' : null),
  };
}
/** The next list as it is read, and what stands around it. Null when it is refused. */
function accepted(d: Dice, checksum?: (address: Address) => Address): { lines: ReadLine[]; known: Known } | null {
  let lines: ReadLine[];
  try {
    lines = readList({ csv: write(d, checksum).csv });
  } catch {
    return null;
  }
  // Somebody twice, now and then.
  if (lines.length > 1 && d.chance(0.2)) lines[1] = { ...lines[1]!, address: lines[0]!.address };
  const known = surroundings(d, lines);
  const same = known.sameListAs('0x');
  return { lines, known: { ...known, sameListAs: () => same } };
}

export interface Paid {
  lists: number;
  taken: number;
  ordinary: number;
  /** Lists that are read as something else than what they say. */
  wrong: string[];
  /** Ordinary lists that are refused. */
  refused: string[];
}
export interface Boxed {
  lists: number;
  accepted: number;
  warned: number;
  /** Where what came back is not the same thing, to be judged by the test. */
  other: { box: string; lines: [again: unknown[][], first: unknown[][]]; checked: [again: CheckedList, first: CheckedList] }[];
}

/** `skip` throws exactly the dice of one list and does nothing else. `look` makes the lists from there and says what came of them. */
const JOBS = {
  paid: {
    skip: (d: Dice): unknown => write(d, asItIs),
    look(d: Dice, lists: number): Paid {
      const seen: Paid = { lists, taken: 0, ordinary: 0, wrong: [], refused: [] };
      for (let i = 0; i < lists; i++) {
        const list = write(d);
        const read = paid(list.csv);
        if (read !== null) seen.taken++;
        if (read !== null && (!list.headed || read.join() !== list.should.join()))
          seen.wrong.push(`${JSON.stringify(list.csv)}\n  read   ${read.join(' | ')}\n  should ${list.should.join(' | ')}`);
        if (list.ordinary) seen.ordinary++;
        if (list.ordinary && read === null) seen.refused.push(JSON.stringify(list.csv));
      }
      return seen;
    },
  },
  boxed: {
    skip: (d: Dice): unknown => accepted(d, asItIs),
    look(d: Dice, lists: number): Boxed {
      const seen: Boxed = { lists, accepted: 0, warned: 0, other: [] };
      for (let i = 0; i < lists; i++) {
        const list = accepted(d);
        if (list === null) continue;
        const { lines, known } = list;
        const before = checkList(lines, known);
        if (before.errors > 0) continue;
        seen.accepted++;
        if (before.warnings > 0) seen.warned++;
        const box = page.csvOf(view(lines, before.problems));
        const again = readList({ csv: box });
        const after = checkList(again, known);
        const [is, was] = [plain(again), plain(lines)];
        // Stricter than `toEqual`, so whatever that would find is among these.
        if (!isDeepStrictEqual(is, was) || !isDeepStrictEqual(after, before))
          seen.other.push({ box, lines: [is, was], checked: [after, before] });
      }
      return seen;
    },
  },
};
type Job = keyof typeof JOBS;
const asItIs = (address: Address): Address => address;

/** Lists from the place `from` of the dice on. `end`: where the next piece starts. */
interface Piece {
  readonly nth: number;
  readonly from: number;
  readonly lists: number;
  readonly end: number;
}
type Asked =
  { readonly job: Job; readonly ahead: { readonly seed: number; readonly lists: number } } | { readonly job: Job; readonly piece: Piece };
type Said = { readonly piece: Piece } | { readonly ready: true } | { readonly nth: number; readonly seen: Paid | Boxed };

const LISTS_IN_A_PIECE = 2_000;
function answer(asked: Asked, say: (said: Said) => void): void {
  const { skip, look } = JOBS[asked.job];
  if ('piece' in asked) {
    const { nth, from, lists, end } = asked.piece;
    const d = dice(from);
    const seen = look(d, lists);
    // Otherwise these would be other lists than those of one row of dice.
    if (d.at() !== end) throw new Error(`piece ${nth} ends at ${d.at()}, and the next one starts at ${end}`);
    say({ nth, seen });
    return;
  }
  const { seed, lists } = asked.ahead;
  const d = dice(seed);
  for (let done = 0; done < lists; done += LISTS_IN_A_PIECE) {
    const [from, count] = [d.at(), Math.min(LISTS_IN_A_PIECE, lists - done)];
    for (let i = 0; i < count; i++) skip(d);
    say({ piece: { nth: done / LISTS_IN_A_PIECE, from, lists: count, end: d.at() } });
  }
  say({ ready: true });
}

/** What this file does when `start` runs it in a thread of its own. */
const THREAD = 'reads many lists';
if (workerData === THREAD) {
  // Most lists are refused, and nobody looks at where in the code.
  Error.stackTraceLimit = 0;
  parentPort!.on('message', (asked: Asked) => answer(asked, (said) => parentPort!.postMessage(said)));
  parentPort!.postMessage({ ready: true } satisfies Said);
}

/** One thread for each processor, each with this file, the reader and their packages as one file of plain JavaScript: it is there at once. */
async function start(): Promise<Worker[]> {
  const { build } = await import('esbuild');
  const service = fileURLToPath(new URL('../../', import.meta.url));
  // In here Node finds the packages of this service.
  const dir = await mkdtemp(join(service, 'node_modules/.lists-'));
  try {
    const outfile = join(dir, 'many-lists.mjs');
    await build({
      entryPoints: [fileURLToPath(import.meta.url)],
      outfile,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: `node${process.versions.node}`,
      logLevel: 'error',
      // Some of what it uses is CommonJS, and asks for Node's own modules with `require`.
      banner: { js: `import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);` },
    });
    return await Promise.all(
      Array.from({ length: Math.min(4, availableParallelism()) }, async () => {
        const thread = new Worker(pathToFileURL(outfile), { workerData: THREAD, execArgv: [] });
        // Then it has read its file. An error in there comes out here.
        await once(thread, 'message');
        return thread;
      }),
    );
  } finally {
    await rm(dir, { recursive: true });
  }
}

/** All `lists` from `seed`, in the order of the dice whichever thread was faster. */
async function all<T extends Paid | Boxed>(job: Job, seed: number, lists: number): Promise<T[]> {
  const threads = await start();
  try {
    return await new Promise<T[]>((done, failed) => {
      const waiting: Piece[] = [];
      const idle: Worker[] = [];
      const seen: T[] = [];
      let answered = 0;
      const next = (): void => {
        while (waiting.length > 0 && idle.length > 0) idle.pop()!.postMessage({ job, piece: waiting.shift()! } satisfies Asked);
      };
      for (const thread of threads) {
        thread.on('error', failed);
        thread.on('exit', () => failed(new Error('a thread ended before all lists were read')));
        thread.on('message', (said: Said) => {
          if ('piece' in said) waiting.push(said.piece);
          else idle.push(thread);
          if ('nth' in said) {
            seen[said.nth] = said.seen as T;
            answered += said.seen.lists;
          }
          if (answered === lists) done(seen);
          else next();
        });
      }
      const [ahead, ...others] = threads;
      idle.push(...others);
      ahead!.postMessage({ job, ahead: { seed, lists } } satisfies Asked);
    });
  } finally {
    await Promise.all(threads.map((thread) => thread.terminate()));
  }
}

const total = (of: number[]): number => of.reduce((sum, n) => sum + n, 0);
/** Reads `lists` random lists from `seed`: is everybody in them paid what they say, or the list refused? */
export async function readMany(seed: number, lists: number): Promise<Paid> {
  const parts = await all<Paid>('paid', seed, lists);
  return {
    lists: total(parts.map((p) => p.lists)),
    taken: total(parts.map((p) => p.taken)),
    ordinary: total(parts.map((p) => p.ordinary)),
    wrong: parts.flatMap((p) => p.wrong),
    refused: parts.flatMap((p) => p.refused),
  };
}
/** Puts `lists` random lists from `seed` into the box and reads them again. */
export async function boxMany(seed: number, lists: number): Promise<Boxed> {
  const parts = await all<Boxed>('boxed', seed, lists);
  return {
    lists: total(parts.map((p) => p.lists)),
    accepted: total(parts.map((p) => p.accepted)),
    warned: total(parts.map((p) => p.warned)),
    other: parts.flatMap((p) => p.other),
  };
}
