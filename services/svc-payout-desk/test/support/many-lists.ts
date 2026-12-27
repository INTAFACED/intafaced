import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { availableParallelism, cpus, loadavg } from 'node:os';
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
 * Very many random lists, on all processors. They are the lists of one row of dice, one after the other, so where a list starts depends on
 * all before it. But any place in the row could be the start of a list, and two who write lists from different places soon come to the same
 * place, after 30 lists or so, and write the same ones from then on. So a thread begins a little before its piece of the row, and `all` keeps
 * what it found only when it began the piece exactly where the piece before it ended. Otherwise the piece is done again from there.
 *
 * Nothing in here decides whether a test passes: the tests do.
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

/** `skip` throws exactly the dice of one list and does nothing else. `look` makes `most` lists, or those that start before `end`. */
const JOBS = {
  paid: {
    skip: (d: Dice): unknown => write(d, asItIs),
    look(d: Dice, end: number, most: number): Paid {
      const seen: Paid = { lists: 0, taken: 0, ordinary: 0, wrong: [], refused: [] };
      for (; seen.lists < most && d.thrown() < end; seen.lists++) {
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
    look(d: Dice, end: number, most: number): Boxed {
      const seen: Boxed = { lists: 0, accepted: 0, warned: 0, other: [] };
      for (; seen.lists < most && d.thrown() < end; seen.lists++) {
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

/** The lists that start in one piece of the row of dice, from `begin` to `end`. `sure`: a list does start at `begin`. */
interface Piece {
  readonly job: Job;
  readonly seed: number;
  readonly begin: number;
  readonly end: number;
  readonly sure: boolean;
  readonly most: number;
}
interface Found<T> {
  /** Where the first list of it starts, and where the first one after it. */
  readonly from: number;
  readonly to: number;
  readonly seen: T;
}
/** In dice. A list takes about 120. */
const PIECE = 250_000;
const EARLY = 25_000;

function find({ job, seed, begin, end, sure, most }: Piece): Found<Paid | Boxed> {
  const d = dice(seed, sure ? begin : Math.max(0, begin - EARLY));
  while (d.thrown() < begin) JOBS[job].skip(d);
  const from = d.thrown();
  const seen = JOBS[job].look(d, end, most);
  return { from, to: d.thrown(), seen };
}

/** What this file does when `start` runs it in a thread of its own. */
const THREAD = 'reads many lists';
if (workerData === THREAD) {
  // Most lists are refused, and nobody looks at where in the code.
  Error.stackTraceLimit = 0;
  parentPort!.on('message', (piece: Piece) => parentPort!.postMessage(find(piece)));
  parentPort!.postMessage('ready');
}

/** One thread for each processor, each with this file, the reader and their packages as one file of plain JavaScript: it is there at once. */
async function start(): Promise<Worker[]> {
  const t0 = performance.now();
  const { build } = await import('esbuild');
  const t1 = performance.now();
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
    const t2 = performance.now();
    const made = await Promise.all(
      Array.from({ length: Math.min(4, availableParallelism()) }, async () => {
        const thread = new Worker(pathToFileURL(outfile), { workerData: THREAD, execArgv: [] });
        // Then it has read its file. An error in there comes out here.
        await once(thread, 'message');
        return thread;
      }),
    );
    process.stderr.write(
      `PROBE node ${process.version} ${cpus()[0]!.model} x${availableParallelism()} load ${loadavg()[0]} import ${Math.round(t1 - t0)} build ${Math.round(t2 - t1)} threads ${Math.round(performance.now() - t2)}\n`,
    );
    return made;
  } finally {
    await rm(dir, { recursive: true });
  }
}

/** The first `lists` lists of the row of dice `seed`, piece by piece in their order. */
async function all<T extends Paid | Boxed>(job: Job, seed: number, lists: number): Promise<T[]> {
  const threads = await start();
  const [t, u] = [performance.now(), process.cpuUsage()];
  try {
    const broken = new Promise<never>((_, failed) => {
      for (const thread of threads) thread.once('error', failed);
    });
    // Also when nobody is waiting for an answer just then.
    broken.catch(() => undefined);
    // Each thread is given one thing after the other, and answers in that order.
    const ask = async (thread: Worker, piece: Omit<Piece, 'job' | 'seed'>): Promise<Found<T>> => {
      const answer = once(thread, 'message');
      thread.postMessage({ job, seed, ...piece } satisfies Piece);
      const [found] = (await Promise.race([answer, broken])) as [Found<T>];
      return found;
    };
    const found: Found<T>[] = [];
    let [next, at, left] = [0, 0, lists];
    const seen: T[] = [];
    /** Puts what is there together, as far as it goes without a gap. */
    const join = async (thread: Worker): Promise<void> => {
      for (let part = found[seen.length]; part !== undefined && left > 0; part = found[seen.length]) {
        if (part.from !== at || part.seen.lists > left)
          part = await ask(thread, { begin: at, end: (seen.length + 1) * PIECE, sure: true, most: left });
        seen.push(part.seen);
        at = part.to;
        left -= part.seen.lists;
      }
    };
    let joining = Promise.resolve();
    await Promise.all(
      threads.map(async (thread) => {
        while (left > 0) {
          const nth = next++;
          found[nth] = await ask(thread, { begin: nth * PIECE, end: (nth + 1) * PIECE, sure: nth === 0, most: lists });
          await (joining = joining.then(() => join(thread)));
        }
      }),
    );
    const c = process.cpuUsage(u);
    process.stderr.write(
      `PROBE ${job} wall ${Math.round(performance.now() - t)} cpu ${Math.round((c.user + c.system) / 1000)} load ${loadavg()[0]}\n`,
    );
    return seen;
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
