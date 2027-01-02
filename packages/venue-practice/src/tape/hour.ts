import { open, rename, rm, type FileHandle } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, brotliDecompress, constants } from 'node:zlib';

/**
 * One hour of the real market's trades on disk: as lines while it is young, packed by market once nothing is added to it any more.
 *
 * Only what was surely heard is written down as heard. A time of which nothing is written is a gap, so a stop at any moment can never leave one that
 * looks like a quiet market. A line that was cut off lacks its end and doesn't count.
 *
 *   t,BTC,<number>,<time>,<price>,<size>,B    a trade, `B` bought and `S` sold by whoever took the price
 *   s,.                                       nobody is heard from here on
 *   o,BTC,<from>,.                            this market is heard from then on, as far as the next `u` says
 *   u,<until>,.                               everything of the markets that are heard is above, up to then
 *   c,BTC,<until>,.                           this market is heard no longer, and wasn't since then, whatever stands above
 *   h,BTC,<from>,<to>,.                       this market was heard in that time
 */
export const HOUR_MS = 3_600_000;
export type Span = readonly [fromMs: number, toMs: number];
export interface CoinHour {
  /** `<number>,<time>,<price>,<size>,B`, the oldest first, each once. */
  readonly trades: readonly string[];
  /** When every trade of it was heard, in order and without touching. */
  readonly heard: readonly Span[];
}

const NOTHING: CoinHour = { trades: [], heard: [] };
const READ_BYTES = 64 * 1024;
const AT_ONCE = 1_000;
/** Orders are filled in this same process: whatever else waits goes first. */
export const breath = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
/** The length of the list stands in so many digits at the very end of a packed hour. */
const TAIL = 10;
const pack = promisify(brotliCompress);
const unpack = promisify(brotliDecompress);

export const hourOf = (ms: number): number => Math.floor(ms / HOUR_MS) * HOUR_MS;
/** Without a comma or a line break in it, and only letters a file holds in one byte. */
export const nameOf = (coin: string): string => encodeURI(coin).replaceAll(',', '%2C');
const isGone = (error: unknown): boolean => error instanceof Error && 'code' in error && error.code === 'ENOENT';

export function placeOf(dir: string, hourMs: number): { readonly day: string; readonly lines: string; readonly packed: string } {
  const at = new Date(hourMs).toISOString();
  const day = path.join(dir, at.slice(0, 10));
  return { day, lines: path.join(day, `${at.slice(11, 13)}.txt`), packed: path.join(day, `${at.slice(11, 13)}.pack`) };
}

/** In order, and joined where they touch. */
export function joined(spans: readonly Span[]): Span[] {
  const out: [number, number][] = [];
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (to <= from) continue;
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

/** The exchange's number of a trade is its own only together with the market and the time. */
async function inOrder(lines: readonly string[]): Promise<string[]> {
  const seen = new Set<string>();
  const rows: { readonly line: string; readonly ms: number }[] = [];
  let at = 0;
  for (const line of lines) {
    if ((at += 1) % AT_ONCE === 0) await breath();
    const end = line.indexOf(',', line.indexOf(',') + 1);
    const key = line.slice(0, end);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push({ line, ms: Number(key.slice(key.indexOf(',') + 1)) });
  }
  // Trades of the same moment stay as they came: the last of them is where a candle closes.
  return rows.sort((a, b) => a.ms - b.ms).map(({ line }) => line);
}

class Lines {
  readonly trades = new Map<string, string[]>();
  private readonly spans = new Map<string, Span[]>();
  private readonly open = new Map<string, number>();
  private untilMs = Number.NEGATIVE_INFINITY;

  constructor(private readonly only: string | null) {}

  take(line: string): void {
    const kind = line[0];
    if (kind === 't') {
      if (this.only !== null && !line.startsWith(`${this.only},`, 2)) return;
      const end = line.indexOf(',', 2);
      const trade = line.slice(end + 1);
      if (end < 0 || !/^\d+,\d+,[\d.]+,[\d.]+,[BS]$/.test(trade)) return;
      const name = line.slice(2, end);
      const had = this.trades.get(name);
      if (had) had.push(trade);
      else this.trades.set(name, [trade]);
      return;
    }
    const parts = line.split(',');
    if (parts.pop() !== '.') return;
    if (kind === 's') {
      for (const name of [...this.open.keys()]) this.end(name);
      this.untilMs = Number.NEGATIVE_INFINITY;
      return;
    }
    if (kind === 'u') {
      this.untilMs = Math.max(this.untilMs, Number(parts[1]));
      return;
    }
    const [, name = '', from, to] = parts;
    if (this.only !== null && name !== this.only) return;
    if (kind === 'o') {
      this.end(name);
      this.open.set(name, Number(from));
    } else if (kind === 'h') this.add(name, [Number(from), Number(to)]);
    else if (kind === 'c') {
      this.end(name);
      const until = Number(from);
      this.spans.set(
        name,
        (this.spans.get(name) ?? []).map(([a, b]): Span => [a, Math.min(b, until)]),
      );
    }
  }

  private add(name: string, span: Span): void {
    this.spans.set(name, [...(this.spans.get(name) ?? []), span]);
  }

  private end(name: string): void {
    const from = this.open.get(name);
    if (from !== undefined && from < this.untilMs) this.add(name, [from, this.untilMs]);
    this.open.delete(name);
  }

  names(): string[] {
    for (const name of [...this.open.keys()]) this.end(name);
    return [...new Set([...this.trades.keys(), ...this.spans.keys()])].sort();
  }

  async of(name: string): Promise<CoinHour> {
    return { trades: await inOrder(this.trades.get(name) ?? []), heard: joined(this.spans.get(name) ?? []) };
  }
}

async function readLines(file: string, only: string | null): Promise<Lines> {
  const lines = new Lines(only);
  let rest = '';
  for await (const piece of createReadStream(file, { encoding: 'latin1', highWaterMark: READ_BYTES })) {
    const text = rest + String(piece);
    let from = 0;
    for (let end = text.indexOf('\n'); end >= 0; end = text.indexOf('\n', from)) {
      if (end > from) lines.take(text.slice(from, end));
      from = end + 1;
    }
    rest = text.slice(from);
  }
  return lines;
}

type Entry = readonly [at: number, bytes: number, trades: number, heard: readonly Span[]];

async function readPacked(file: string, name: string): Promise<CoinHour> {
  const handle = await open(file, 'r');
  try {
    const piece = async (at: number, bytes: number) => (await handle.read(Buffer.alloc(bytes), 0, bytes, at)).buffer;
    const { size } = await handle.stat();
    const length = Number((await piece(size - TAIL, TAIL)).toString('latin1'));
    const list: Record<string, Entry> = JSON.parse((await piece(size - TAIL - length, length)).toString('latin1'));
    const entry = Object.hasOwn(list, name) ? list[name] : undefined;
    if (!entry) return NOTHING;
    const [at, bytes, , heard] = entry;
    const text = bytes === 0 ? '' : (await unpack(await piece(at, bytes))).toString('latin1');
    return { trades: text === '' ? [] : text.split('\n'), heard };
  } finally {
    await handle.close();
  }
}

/** What is known of one market in that hour. */
export async function readHour(dir: string, hourMs: number, coin: string): Promise<CoinHour> {
  const place = placeOf(dir, hourMs);
  const name = nameOf(coin);
  const packed = () =>
    readPacked(place.packed, name).catch((error: unknown) => {
      if (isGone(error)) return null;
      throw error;
    });
  const known = await packed();
  if (known) return known;
  try {
    const lines = await readLines(place.lines, name);
    lines.names();
    return await lines.of(name);
  } catch (error) {
    if (!isGone(error)) throw error;
    // It was packed in between, or nothing was ever written.
    return (await packed()) ?? NOTHING;
  }
}

async function writeAll(handle: FileHandle, lines: Lines): Promise<void> {
  const list: Record<string, Entry> = {};
  let at = 0;
  for (const name of lines.names()) {
    const { trades, heard } = await lines.of(name);
    const block =
      trades.length === 0
        ? Buffer.alloc(0)
        : await pack(Buffer.from(trades.join('\n'), 'latin1'), { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } });
    if (block.length > 0) await handle.write(block);
    list[name] = [at, block.length, trades.length, heard];
    at += block.length;
    await breath();
  }
  const text = JSON.stringify(list);
  await handle.write(Buffer.from(text + String(text.length).padStart(TAIL, '0'), 'latin1'));
  await handle.sync();
}

/** Packs an hour that nothing is added to any more. The lines go only once the packed hour is whole on disk. */
export async function packHour(dir: string, hourMs: number): Promise<void> {
  const place = placeOf(dir, hourMs);
  const lines = await readLines(place.lines, null);
  const made = `${place.packed}.tmp`;
  const handle = await open(made, 'w');
  try {
    await writeAll(handle, lines);
  } finally {
    await handle.close();
  }
  await rename(made, place.packed);
  await rm(place.lines);
}
