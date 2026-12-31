import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, sep } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { formatAmount } from '@intafaced/money-math';
import type { Code } from '@intafaced/strategy-lab-contract';
import type { Candle } from '../fx.js';
import { Refusal, isRefusalCode } from '../refusal.js';
import type { Position, Signal, Wish } from './signal.js';

/** What a trader's code may use. Technical bounds of this process, not a price or a plan. */
export interface CodeLimits {
  /** Work of the processor, not time that passes: on a busy computer harmless code would otherwise be called too slow. */
  readonly candleMs: number;
  readonly memoryBytes: number;
  /** The whole process is ended when one answer takes this long, whatever it is doing. By the clock, so it leaves room for a busy computer. */
  readonly answerMs: number;
  /** All its work in this process together. null: no end, for a run that goes on for months. */
  readonly totalMs: number | null;
  /**
   * What it says when it breaks. `all` while it is written, on made-up candles. `where` on real ones: only the line and the kind of
   * mistake, because one counted try could otherwise play a thousand settings on the side and call out the best one.
   */
  readonly tell: 'all' | 'where';
}
export const CODE_LIMITS: CodeLimits = { candleMs: 200, memoryBytes: 32 * 1_048_576, answerMs: 30_000, totalMs: 10_000, tell: 'all' };
/** A test plays the code about ten times over; an ordinary strategy needs a second for each. */
export const TEST_LIMITS: CodeLimits = { ...CODE_LIMITS, totalMs: 120_000, tell: 'where' };

const SERVICE = realpathSync(fileURLToPath(new URL('../..', import.meta.url)));
const CHILD = join(SERVICE, 'sandbox', 'child.mjs');

/** The files the child may read: its own, and the interpreter's packages, wherever the package manager really keeps them. */
function readable(): string[] {
  const from = createRequire(join(SERVICE, 'package.json'));
  const core = realpathSync(from.resolve('quickjs-emscripten-core'));
  const release = realpathSync(from.resolve('@jitl/quickjs-wasmfile-release-sync'));
  const types = realpathSync(createRequire(core).resolve('@jitl/quickjs-ffi-types'));
  /** The `node_modules` folder a file lies in: a package finds its own dependencies next to itself. */
  const modulesOf = (file: string): string => file.slice(0, file.lastIndexOf(`${sep}node_modules${sep}`) + `${sep}node_modules`.length);
  return [join(SERVICE, 'sandbox'), join(SERVICE, 'package.json'), join(SERVICE, 'node_modules'), ...[core, release, types].map(modulesOf)];
}

/** What Node itself forbids the child: writing, other processes, workers, native code, and reading anything but its own few files. */
export const walls = (): string[] => [
  '--permission',
  ...readable().map((path) => `--allow-fs-read=${path}`),
  '--max-old-space-size=128',
  '--no-warnings',
];

const WISHES: Record<string, Wish> = {
  '': { enterLong: false, exitLong: false, enterShort: false, exitShort: false },
  long: { enterLong: true, exitLong: false, enterShort: false, exitShort: false },
  short: { enterLong: false, exitLong: false, enterShort: true, exitShort: false },
  flat: { enterLong: false, exitLong: true, enterShort: false, exitShort: true },
};

/**
 * One process for one trader's strategy. It never gets more than one closed candle at a time, so a later price is not even in its
 * memory. Any failure ends it.
 */
export class CodeProcess {
  private waiting: { resolve: (line: string) => void; reject: (error: Error) => void } | null = null;
  private ended: Refusal | null = null;
  private up = false;

  private constructor(
    private readonly child: ChildProcessWithoutNullStreams,
    private readonly limits: CodeLimits,
  ) {
    createInterface({ input: child.stdout }).on('line', (line) => {
      const { waiting } = this;
      this.waiting = null;
      waiting?.resolve(line);
    });
    const over = (why: string) => (): void => {
      this.ended ??= new Refusal('lab.code_failed', why);
      const { waiting } = this;
      this.waiting = null;
      waiting?.reject(this.ended);
    };
    child.stdin.on('error', over('the process running the code went away'));
    child.on('error', over('the process for the code could not be started'));
    let complaint = '';
    child.stderr.on('data', (d: Buffer) => (complaint = (complaint + d.toString()).slice(0, 2_000)));
    child.on('exit', () =>
      over(
        this.up
          ? 'the process running the code ended, most likely because it used too much memory'
          : `the process for the code did not start: ${/^\w*Error.*$/m.exec(complaint)?.[0] ?? 'no reason given'}`,
      )(),
    );
  }

  static async start(limits: CodeLimits = CODE_LIMITS): Promise<CodeProcess> {
    // Windows needs SystemRoot to start a process at all. Nothing else of our environment goes along.
    const env = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot ?? 'C:\\Windows' } : {};
    const child = spawn(process.execPath, [...walls(), CHILD], {
      env,
      cwd: join(SERVICE, 'sandbox'),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const it = new CodeProcess(child, limits);
    // Starting Node on a busy computer takes seconds; that is not the trader's fault.
    await it.answer(60_000);
    it.up = true;
    return it;
  }

  private answer(ms = this.limits.answerMs): Promise<string> {
    if (this.ended !== null) return Promise.reject(this.ended);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.end(new Refusal('lab.code_too_slow', `the code gave no answer within ${ms} ms`));
      }, ms);
      this.waiting = {
        resolve: (line) => {
          clearTimeout(timer);
          resolve(line);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
    });
  }

  private async ask(line: string): Promise<string> {
    const answer = this.answer();
    if (this.ended === null) this.child.stdin.write(`${line}\n`);
    const said = await answer;
    if (!said.startsWith('no ')) return said;
    const [, code = '', text = ''] = /^no (\S+) (.*)$/.exec(said) ?? [];
    let detail: string;
    try {
      detail = String(JSON.parse(text));
    } catch {
      detail = 'the code failed';
    }
    const refusal = new Refusal(isRefusalCode(code) ? code : 'lab.code_failed', detail);
    this.end(refusal);
    throw refusal;
  }

  /** A strategy from its beginning, with nothing left over from an earlier one. The one before it stops working. */
  async signal(code: Code): Promise<Signal> {
    const inputs = Object.fromEntries(code.inputs.map((i) => [i.name, Number(i.value)]));
    await this.ask(JSON.stringify({ source: code.source, inputs, limits: this.limits }));
    return {
      next: async (b: Candle, position: Position): Promise<Wish> => {
        const prices = [b.o, b.h, b.l, b.c, b.v].map(formatAmount).join(' ');
        const said = await this.ask(`${b.t} ${prices} ${position}`);
        const wish = said.startsWith('ok ') ? WISHES[said.slice(3)] : undefined;
        if (wish === undefined) throw new Refusal('lab.code_failed', 'the code gave an answer the lab does not know');
        return wish;
      },
    };
  }

  end(why = new Refusal('lab.code_failed', 'the process was ended')): void {
    this.ended ??= why;
    const { waiting } = this;
    this.waiting = null;
    waiting?.reject(this.ended);
    this.child.kill('SIGKILL');
  }
}

/** Drafts and comparisons may each start a process. This many at once; the others wait their turn. */
const AT_ONCE = 3;
let inside = 0;
const queue: (() => void)[] = [];
export async function roomForCode<T>(work: () => Promise<T>): Promise<T> {
  if (inside >= AT_ONCE) await new Promise<void>((resolve) => queue.push(resolve));
  else inside += 1;
  try {
    return await work();
  } finally {
    // The place goes straight to the next one waiting, so nobody can slip in between.
    const next = queue.shift();
    if (next) next();
    else inside -= 1;
  }
}

/** Dates and times written into the code, for the trust report. */
export function datesIn(source: string): string[] {
  const found = source.match(/\b(19|20)\d{2}[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])\b|\b1[0-9]{9}(\d{3})?\b|\b1[0-9]e(9|12)\b/g);
  return [...new Set(found ?? [])];
}
