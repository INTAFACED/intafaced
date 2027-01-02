import { mkdirSync, readFileSync } from 'node:fs';
import { appendFile, mkdir, readdir, rename, rm, stat, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { RealTrade, TradeListener } from '@intafaced/market-reader';
import { HOUR_MS, hourOf, nameOf, packHour, placeOf } from './hour.js';

const WRITE_EVERY_MS = 2_000;
const STATUS_EVERY_MS = 30_000;
const TIDY_EVERY_MS = 600_000;
/**
 * A trade of one market may come so much later than one of another. Until then nobody says that a moment is whole. None of 255,096 came more than
 * a quarter of a second later (2 Jan 2027). What is heard in this time before a restart can end as a gap.
 */
const LATE_MS = 1_500;
/** What is told again after a cut can go back this far. An hour is packed only after that, so nothing is ever added to a packed one. */
const LINES_MS = 24 * HOUR_MS;
/** About five minutes of the busiest day. Whoever waits longer than that for the disk loses its own work, and nobody else's. */
const MOST_WAITING = 400_000;
/** A year of ordinary days. */
const MOST_BYTES = 12 * 1024 ** 3;
/** What is left on the disk belongs to the accounts and the services beside it. Nothing is added below this, and nothing deleted either. */
const LEAST_FREE = 5 * 1024 ** 3;
const WARN_EVERY_MS = 60_000;
const DAY = /^\d{4}-\d\d-\d\d$/;
export const TAPE_STATUS = 'status.json';

export interface TapeStatus {
  readonly atMs: number;
  /** Every trade of the markets that are heard is written down up to here. */
  readonly heardToMs: number | null;
  readonly markets: number;
  readonly firstDay: string | null;
  readonly bytes: number;
  readonly days: Readonly<Record<string, number>>;
  /** Since this program started. */
  readonly trades: number;
  readonly lost: number;
  /** Whole days that went because the limit was reached, since the recording began. */
  readonly droppedDays: number;
  readonly problem: string | null;
}

export interface TapeOptions {
  readonly dir: string;
  readonly warn: (message: string) => void;
  readonly clock?: () => number;
  readonly mostBytes?: number;
  readonly mostWaiting?: number;
  readonly freeBytes?: () => Promise<number>;
  readonly append?: (file: string, text: string) => Promise<void>;
}

const droppedBefore = (dir: string): number => {
  try {
    const { droppedDays } = JSON.parse(readFileSync(path.join(dir, TAPE_STATUS), 'utf8'));
    return Number.isSafeInteger(droppedDays) ? droppedDays : 0;
  } catch {
    return 0;
  }
};

/**
 * Writes down every public trade of every market the reader follows, because the exchange keeps none for us. It hears what the reader hears anyway and
 * asks for nothing. Who bought and who sold is not kept. What is on disk and how it says what is missing: `hour.ts`.
 *
 * Orders are filled in this same process. So a trade is only put in line here, the disk is written in the background, and when it can't keep up, what
 * waits is dropped and that time is a gap.
 */
export class TradeTape implements TradeListener {
  private readonly dir: string;
  private readonly warn: (message: string) => void;
  private readonly clock: () => number;
  private readonly freeBytes: () => Promise<number>;
  private isFull = false;
  private readonly append: (file: string, text: string) => Promise<void>;
  private readonly names = new Map<string, string>();
  /** The markets that are heard, and since when. */
  private readonly open = new Map<string, number>();
  /** Heard again, and what it was told from before hasn't come yet. */
  private readonly starting = new Set<string>();
  private readonly lastMs = new Map<string, number>();
  private newestMs = Number.NEGATIVE_INFINITY;
  /** As the trades say it themselves, also where the exchange's clock is ahead of ours. */
  private furthestMs = Number.NEGATIVE_INFINITY;
  private saidMs = Number.NEGATIVE_INFINITY;
  /** The hour in which the markets that are heard are written down. */
  private hour: number | null = null;
  private waiting = new Map<number, string[]>();
  private count = 0;
  private writing: Promise<void> | null = null;
  private tidying: Promise<void> | null = null;
  private readonly timers: NodeJS.Timeout[];
  private warnedMs = Number.NEGATIVE_INFINITY;
  private closed = false;
  private days: Readonly<Record<string, number>> = {};
  private trades = 0;
  private lost = 0;
  private droppedDays: number;
  private problem: string | null = null;

  constructor(private readonly options: TapeOptions) {
    this.dir = options.dir;
    this.warn = options.warn;
    this.clock = options.clock ?? Date.now;
    this.append = options.append ?? appendFile;
    this.freeBytes =
      options.freeBytes ??
      (async () => {
        const { bavail, bsize } = await statfs(this.dir);
        return bavail * bsize;
      });
    mkdirSync(this.dir, { recursive: true });
    this.droppedDays = droppedBefore(this.dir);
    this.timers = [
      setInterval(() => void this.write(), WRITE_EVERY_MS),
      setInterval(() => void this.note(), STATUS_EVERY_MS),
      setInterval(() => void this.tidy(), TIDY_EVERY_MS),
    ];
    for (const timer of this.timers) timer.unref();
    void this.tidy();
  }

  onEach(coin: string, trades: readonly RealTrade[]): void {
    const [first, last] = [trades[0], trades.at(-1)];
    if (this.closed || !first || !last) return;
    const now = this.clock();
    const name = this.named(coin);
    let oldestMs = Number.POSITIVE_INFINITY;
    for (const { id, timeMs, px, sz, takerSide } of first.timeMs > last.timeMs ? [...trades].reverse() : trades) {
      oldestMs = Math.min(oldestMs, timeMs);
      if (timeMs < now - LINES_MS || timeMs > now + HOUR_MS) continue;
      this.put(hourOf(timeMs), `t,${name},${id},${timeMs},${px},${sz},${takerSide === 'buy' ? 'B' : 'S'}`);
      this.trades += 1;
      this.newestMs = Math.max(this.newestMs, Math.min(timeMs, now));
      this.furthestMs = Math.max(this.furthestMs, timeMs);
      this.lastMs.set(coin, Math.max(this.lastMs.get(coin) ?? 0, timeMs));
    }
    const sinceMs = this.open.get(coin);
    // External: a subscription begins with the market's newest trades from before it, without a hole. Of the oldest moment some may be cut off.
    if (this.starting.delete(coin) && sinceMs !== undefined) this.heard(name, Math.max(oldestMs + 1, now - LINES_MS), sinceMs);
  }

  onHears(coin: string, sinceMs: number): void {
    if (this.closed) return;
    this.starting.add(coin);
    if (this.open.has(coin)) return;
    this.open.set(coin, sinceMs);
    if (this.hour !== null) this.put(this.hour, `o,${this.named(coin)},${sinceMs},.`);
  }

  onLost(coin: string, silently: boolean): void {
    const sinceMs = this.open.get(coin);
    if (this.closed || sinceMs === undefined) return;
    this.say();
    this.open.delete(coin);
    this.starting.delete(coin);
    if (this.hour === null) return;
    const untilMs = Math.max(silently ? Math.max(sinceMs, this.lastMs.get(coin) ?? 0) : this.saidMs, this.clock() - LINES_MS);
    for (let hour = Math.min(hourOf(untilMs), this.hour); hour <= this.hour; hour += HOUR_MS)
      this.put(hour, `c,${this.named(coin)},${Math.max(untilMs, hour)},.`);
  }

  status(): TapeStatus {
    return {
      atMs: this.clock(),
      heardToMs: Number.isFinite(this.saidMs) ? this.saidMs : null,
      markets: this.open.size,
      firstDay: Object.keys(this.days)[0] ?? null,
      bytes: Object.values(this.days).reduce((all, one) => all + one, 0),
      days: this.days,
      trades: this.trades,
      lost: this.lost,
      droppedDays: this.droppedDays,
      problem: this.problem,
    };
  }

  /** Writes what waits. Nobody is heard after that. */
  async close(): Promise<void> {
    if (this.closed) return;
    for (const timer of this.timers) clearInterval(timer);
    await this.writing;
    await this.write();
    this.closed = true;
    await this.note();
  }

  private named(coin: string): string {
    const known = this.names.get(coin);
    if (known !== undefined) return known;
    const name = nameOf(coin);
    this.names.set(coin, name);
    return name;
  }

  private put(hour: number, line: string): void {
    const lines = this.waiting.get(hour);
    if (lines) lines.push(line);
    else this.waiting.set(hour, [line]);
    this.count += 1;
    if (this.count > (this.options.mostWaiting ?? MOST_WAITING)) this.drop([], 'the disk is too slow');
  }

  private heard(name: string, fromMs: number, toMs: number): void {
    for (let hour = hourOf(fromMs); hour < toMs; hour += HOUR_MS)
      this.put(hour, `h,${name},${Math.max(fromMs, hour)},${Math.min(toMs, hour + HOUR_MS)},.`);
  }

  /** The stream is one line of messages. So once a trade has come from any market, those before it have come from every market that is heard. */
  private say(): void {
    const toMs = Math.min(this.newestMs - LATE_MS, this.clock());
    if (toMs <= this.saidMs) return;
    if (this.hour === null) this.begin(hourOf(Math.min(toMs, ...this.open.values())));
    while (this.hour !== null && hourOf(toMs) > this.hour) {
      this.put(this.hour, `u,${this.hour + HOUR_MS},.`);
      this.begin(this.hour + HOUR_MS);
    }
    if (this.hour !== null) this.put(this.hour, `u,${toMs},.`);
    this.saidMs = toMs;
  }

  /** Each hour says by itself who is heard, so that it can be read alone. */
  private begin(hour: number): void {
    this.hour = hour;
    this.put(hour, 's,.');
    for (const [coin, sinceMs] of this.open) this.put(hour, `o,${this.named(coin)},${Math.max(sinceMs, hour)},.`);
  }

  /** Every two seconds by itself. */
  async write(): Promise<void> {
    if (this.writing || this.closed) return;
    if (this.isFull) {
      this.drop([], 'less than 5 GB are free on the disk');
      return;
    }
    this.say();
    const lines = this.waiting;
    if (lines.size === 0) return;
    this.waiting = new Map();
    this.count = 0;
    this.writing = this.store(lines)
      .then(() => {
        this.problem = null;
      })
      .catch((error: unknown) => this.drop([...lines], error instanceof Error ? error.message : String(error)))
      .finally(() => (this.writing = null));
    await this.writing;
  }

  /** What belongs together lies in one piece of one file, the trades before the line that says they are all there. */
  private async store(all: ReadonlyMap<number, readonly string[]>): Promise<void> {
    for (const [hour, lines] of [...all].sort(([a], [b]) => a - b)) {
      const { day, lines: file } = placeOf(this.dir, hour);
      await mkdir(day, { recursive: true });
      // The break in front ends a line that an earlier stop may have cut off.
      await this.append(file, `\n${lines.join('\n')}\n`);
    }
  }

  /** What couldn't be written is given up, and that time stays a gap. Only that a market had fallen silent before is said again. */
  private drop(unwritten: readonly (readonly [number, readonly string[]])[], why: string): void {
    const all = [...unwritten, ...this.waiting];
    this.waiting = new Map();
    this.count = 0;
    this.problem = why;
    for (const [, lines] of all) for (const line of lines) if (line.startsWith('t')) this.lost += 1;
    const ends = all.map(([hour, lines]) => [hour, lines.filter((line) => line.startsWith('c'))] as const);
    for (const [hour, lines] of ends) for (const line of lines) this.put(hour, line);
    for (const [coin, sinceMs] of this.open) this.open.set(coin, Math.max(sinceMs, this.furthestMs + 1));
    if (this.hour !== null) this.begin(this.hour);
    if (this.clock() - this.warnedMs < WARN_EVERY_MS) return;
    this.warnedMs = this.clock();
    this.warn(`the record of trades has a gap: ${why}`);
  }

  /** Packs the hours that are old enough, and makes room. */
  async tidy(): Promise<void> {
    this.tidying ??= this.tidyNow()
      .catch((error: unknown) =>
        this.warn(`the record of trades was not tidied: ${error instanceof Error ? error.message : String(error)}`),
      )
      .finally(() => (this.tidying = null));
    await this.tidying;
  }

  private async tidyNow(): Promise<void> {
    const days = (await readdir(this.dir)).filter((name) => DAY.test(name)).sort();
    const sizes: Record<string, number> = {};
    for (const day of days) {
      const names = await readdir(path.join(this.dir, day));
      for (const name of names.filter((one) => one.endsWith('.txt'))) {
        const hour = Date.parse(`${day}T${name.slice(0, 2)}:00:00Z`);
        if (this.closed || this.clock() < hour + 2 * HOUR_MS + LINES_MS) continue;
        // A stop right after packing left the lines behind.
        if (names.includes(`${name.slice(0, 2)}.pack`)) await rm(path.join(this.dir, day, name));
        else await packHour(this.dir, hour);
      }
      sizes[day] = 0;
      for (const name of await readdir(path.join(this.dir, day))) sizes[day] += (await stat(path.join(this.dir, day, name))).size;
    }
    let all = Object.values(sizes).reduce((sum, one) => sum + one, 0);
    // The last three days may still be written to.
    for (const day of days.slice(0, -3)) {
      if (all <= (this.options.mostBytes ?? MOST_BYTES)) break;
      await rm(path.join(this.dir, day), { recursive: true });
      all -= sizes[day] ?? 0;
      delete sizes[day];
      this.droppedDays += 1;
      this.warn(`the record of trades is full: ${day}, its oldest day, was deleted`);
    }
    this.days = sizes;
    await this.note();
  }

  private async note(): Promise<void> {
    const file = path.join(this.dir, TAPE_STATUS);
    try {
      this.isFull = (await this.freeBytes()) < LEAST_FREE;
      await writeFile(`${file}.tmp`, `${JSON.stringify(this.status())}\n`);
      await rename(`${file}.tmp`, file);
    } catch {
      // It says how the recording stands, and the recording goes on without it.
    }
  }
}
