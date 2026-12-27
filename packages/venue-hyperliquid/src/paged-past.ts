import type { Json } from './wire-json.js';

/** One kind of past of one account, since one moment. A venue lists it oldest first and a page at a time. */
export interface PastQuestion {
  /** Whose past it is, and which one. */
  readonly key: string;
  readonly from: number;
  /** Rows from `startTime` on. With `endTime` none after it. */
  ask(startTime: number, endTime?: number): Promise<readonly Json[]>;
  timeOf(row: Json): number;
  /** A page with fewer rows than this is the last one. */
  readonly cap: number;
  /** More rows than one page holds at the same moment can't be read. */
  tooMany(timeMs: number): Error;
}

/** So many pages are on their way at once at most. */
const SIDE_BY_SIDE = 8;
/** A stretch is planned a little shorter than a page, so a few late rows still fit on it. */
const FULL = 0.9;
/** A few numbers for each past. */
const MOST_PASTS = 5_000;

/** The rows from `startTime` on, one page after another, with `endTime` none after it. */
async function walk(q: PastQuestion, startTime: number, endTime?: number): Promise<Json[]> {
  let rows: Json[] = [];
  let edge = 0;
  for (let first = true; ; first = false) {
    const page = await q.ask(startTime, endTime);
    const lastMs = page.reduce<number>((last, row) => Math.max(last, q.timeOf(row)), startTime);
    if (!first) rows = rows.filter((row) => q.timeOf(row) !== startTime);
    rows.push(...page);
    if (page.length >= q.cap && lastMs === startTime && page.length > edge) throw q.tooMany(startTime);
    if (page.length < q.cap || lastMs === startTime) return rows;
    edge = page.filter((row) => q.timeOf(row) === lastMs).length;
    startTime = lastMs;
  }
}

/**
 * A long past in the time of one page. All of it is asked for every time, because a venue may still correct any row of it. Only where its pages
 * began the last time is remembered, so that they can be asked for side by side. That decides nothing about the answer: a stretch that has
 * become longer than a page is read on, page after page.
 */
export class PagedPast {
  private readonly begins = new Map<string, readonly number[]>();

  /** Every row of it, oldest first. */
  async read(q: PastQuestion): Promise<readonly Json[]> {
    const starts = [q.from, ...(this.begins.get(q.key) ?? []).filter((ms) => ms > q.from)];
    const parts = await Promise.all(
      starts.map(async (startTime, at) => {
        const next = starts[at + 1];
        if (next === undefined) return walk(q, startTime);
        // The rows of that very moment come with the stretch that begins there.
        return (await walk(q, startTime, next)).filter((row) => q.timeOf(row) < next);
      }),
    );
    const rows = parts.flat();
    this.remember(q, rows);
    return rows;
  }

  private remember({ key, cap, timeOf }: PastQuestion, rows: readonly Json[]): void {
    const step = Math.max(Math.floor(cap * FULL), Math.ceil(rows.length / SIDE_BY_SIDE));
    const begins: number[] = [];
    for (let at = step; at < rows.length; at += step) {
      const row = rows[at];
      const ms = row === undefined ? 0 : timeOf(row);
      if (ms > (begins.at(-1) ?? 0)) begins.push(ms);
    }
    this.begins.delete(key);
    if (begins.length > 0) this.begins.set(key, begins);
    for (const oldest of this.begins.keys()) {
      if (this.begins.size <= MOST_PASTS) return;
      this.begins.delete(oldest);
    }
  }
}
