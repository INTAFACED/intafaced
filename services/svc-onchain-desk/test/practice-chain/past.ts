import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createGzip } from 'node:zlib';
import type { Address, Hex } from 'viem';
import { MARKS, pastAccount, type Account } from './dump.js';

/** Every account as one piece of text, so that two of them are the same when their texts are. */
type State = ReadonlyMap<Address, string>;
interface Line {
  readonly block: Hex;
  /** What is another than at the block before. Null: it is gone. */
  readonly now: Readonly<Record<Address, Account | null>>;
}

/**
 * What stood at each of the last blocks. Without it nobody can ask about the final block for as long after a start as a block takes to become final,
 * so what a person stopped would not be final either, and a day with many starts has no end of that.
 *
 * One line is written down for each block, with what it changed, before the block itself is: a stop or a crash at any moment finds it all there. Of
 * a line that was cut off, and of blocks that were not kept, nothing is taken back.
 */
export class Past {
  private all: { readonly block: Hex; readonly state: State }[] = [];
  private lines = 0;

  constructor(
    private readonly file: string,
    private readonly most: number,
  ) {}

  get isEmpty(): boolean {
    return this.all.length === 0;
  }

  /** `accounts`: all of them, or null when this block changed nothing. */
  add(block: Hex, accounts: Readonly<Record<Address, Account>> | null): void {
    const before = this.all.at(-1)?.state ?? new Map<Address, string>();
    const state = accounts === null ? before : stateOf(accounts);
    const line = lineOf(block, before, state);
    this.all.push({ block, state });
    if (this.all.length > this.most) this.all.shift();
    // Now and then the lines of the forgotten ones go.
    if (++this.lines > 3 * this.most) this.writeAll();
    else appendFileSync(this.file, line, { mode: 0o600 });
  }

  /** What was written down up to this block, or nothing when it isn't among them. From here on it goes on after it. */
  takeBack(last: Hex): boolean {
    this.all = [];
    let state: State = new Map();
    for (const text of existsSync(this.file) ? readFileSync(this.file, 'utf8').split('\n') : []) {
      const line = lineIn(text);
      if (line === null) break;
      state = after(state, line);
      this.all.push({ block: line.block, state });
    }
    this.all = this.all.slice(0, this.all.findLastIndex(({ block }) => block === last) + 1).slice(-this.most);
    this.writeAll();
    return this.all.length > 0;
  }

  private writeAll(): void {
    let before: State = new Map();
    const lines = this.all.map(({ block, state }) => {
      const line = lineOf(block, before, state);
      before = state;
      return line;
    });
    writeFileSync(`${this.file}.next`, lines.join(''), { mode: 0o600 });
    renameSync(`${this.file}.next`, this.file);
    this.lines = lines.length;
  }

  /**
   * This network with all of these states, as Anvil takes it: packed, and in hex. It forgets them later in the order in which it read them, so the
   * oldest comes first. Most are the same as the one before, so each is put into words once.
   */
  async packed(dump: object): Promise<string> {
    const zip = createGzip({ level: 1 });
    const parts: Buffer[] = [];
    const done = new Promise<void>((resolve, reject) =>
      zip
        .on('data', (part: Buffer) => parts.push(part))
        .once('end', resolve)
        .once('error', reject),
    );
    zip.write(`${JSON.stringify({ ...dump, historical_states: undefined }).slice(0, -1)},"historical_states":[`);
    let [said, words]: [State | null, Buffer] = [null, Buffer.alloc(0)];
    for (const [i, { block, state }] of this.all.entries()) {
      if (state !== said) [said, words] = [state, Buffer.from(wordsOf(state))];
      zip.write(`${i === 0 ? '' : ','}["${block}",`);
      if (!zip.write(words)) await new Promise((resolve) => zip.once('drain', resolve));
      zip.write(']');
    }
    zip.end(']}');
    await done;
    return Buffer.concat(parts).toString('hex');
  }
}

const stateOf = (accounts: Readonly<Record<Address, Account>>): State =>
  new Map(
    Object.entries(accounts)
      .filter(([address]) => address !== MARKS)
      .map(([address, account]) => [address as Address, JSON.stringify(account)]),
  );
function lineOf(block: Hex, before: State, state: State): string {
  const now = [...state]
    .filter(([address, account]) => before.get(address) !== account)
    .map(([address, account]) => `"${address}":${account}`);
  const gone = [...before.keys()].filter((address) => !state.has(address)).map((address) => `"${address}":null`);
  return `{"block":"${block}","now":{${[...now, ...gone].join(',')}}}\n`;
}
function lineIn(text: string): Line | null {
  try {
    return JSON.parse(text) as Line;
  } catch {
    return null;
  }
}
function after(state: State, { now }: Line): State {
  const changed = Object.entries(now) as [Address, Account | null][];
  if (changed.length === 0) return state;
  const next = new Map(state);
  for (const [address, account] of changed)
    if (account === null) next.delete(address);
    else next.set(address, JSON.stringify(account));
  return next;
}
function wordsOf(state: State): string {
  const all = [...state].map(([address, account]) => [address, pastAccount(JSON.parse(account) as Account)] as const);
  return JSON.stringify({
    accounts: Object.fromEntries(all.map(([address, { is }]) => [address, is])),
    storage: Object.fromEntries(all.map(([address, { holds }]) => [address, holds])),
    block_hashes: {},
  });
}
