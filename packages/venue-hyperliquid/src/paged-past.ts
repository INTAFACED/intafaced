import type { Json } from './wire-json.js';

/** One kind of past of one account, since one moment. A venue lists it oldest first and a page at a time. */
export interface PastQuestion {
  /** Whose past it is, and which one. */
  readonly key: string;
  readonly from: number;
  /** Rows from `startTime` on. With `endTime` none after it. */
  ask(startTime: number, endTime?: number): Promise<readonly Json[]>;
  /** What tells a row from every other one, and its time. Null: no row of this past. */
  read(row: Json): { readonly id: string; readonly time: number } | null;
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

/**
 * A long past in the time of one page. All of it is asked for every time, because a venue may still correct any row of it. Only where its pages
 * began the last time is remembered, so that they can be asked for side by side. That answers only when every stretch still begins with the row
 * it was planned from and none before the last fills a page: then nothing can be missing between them. What has grown at the end is read on from
 * the last beginning, one page after another. Whenever anything doesn't fit, all of it is read that way.
 */
export class PagedPast {
  private readonly begins = new Map<string, readonly number[]>();

  /** Every row of it, each once. */
  async read(q: PastQuestion): Promise<readonly Json[]> {
    const rows = (await this.sideBySide(q)) ?? (await this.pageByPage(q, q.from));
    if (typeof rows === 'number') throw q.tooMany(rows);
    this.remember(q, rows);
    return [...rows.values()].map(({ row }) => row);
  }

  private async sideBySide(q: PastQuestion): Promise<Rows | null> {
    const begins = (this.begins.get(q.key) ?? []).filter((ms) => ms > q.from);
    if (begins.length === 0) return null;
    const starts = [q.from, ...begins];
    const parts = await Promise.all(
      starts.map(async (startTime, at): Promise<Rows | number | null> => {
        const endTime = starts[at + 1];
        if (endTime === undefined) return this.pageByPage(q, startTime);
        const page = await q.ask(startTime, endTime);
        return page.length < q.cap ? this.rowsOf(q, page) : null;
      }),
    );
    const rows: Rows = new Map();
    for (const [at, part] of parts.entries()) {
      if (part === null || typeof part === 'number' || (at > 0 && ![...part.values()].some(({ time }) => time === starts[at]))) return null;
      for (const [id, one] of part) if (!rows.has(id)) rows.set(id, one);
    }
    return rows;
  }

  /** A number: more rows than one page holds lie at that moment. */
  private async pageByPage(q: PastQuestion, from: number): Promise<Rows | number> {
    const rows: Rows = new Map();
    let startTime = from;
    for (;;) {
      const page = await q.ask(startTime);
      const known = rows.size;
      let lastTime = startTime;
      for (const [id, one] of this.rowsOf(q, page)) {
        lastTime = Math.max(lastTime, one.time);
        if (!rows.has(id)) rows.set(id, one);
      }
      if (page.length < q.cap || rows.size === known) return rows;
      if (lastTime === startTime) return startTime;
      startTime = lastTime;
    }
  }

  private rowsOf(q: PastQuestion, page: readonly Json[]): Rows {
    const rows: Rows = new Map();
    for (const row of page) {
      const is = q.read(row);
      if (is && !rows.has(is.id)) rows.set(is.id, { row, time: is.time });
    }
    return rows;
  }

  private remember({ key, cap }: PastQuestion, rows: Rows): void {
    const step = Math.max(Math.floor(cap * FULL), Math.ceil(rows.size / SIDE_BY_SIDE));
    const begins: number[] = [];
    let at = 0;
    for (const { time } of rows.values()) if (at++ % step === 0 && at > 1 && time > (begins.at(-1) ?? 0)) begins.push(time);
    this.begins.delete(key);
    if (begins.length > 0) this.begins.set(key, begins);
    for (const oldest of this.begins.keys()) {
      if (this.begins.size <= MOST_PASTS) return;
      this.begins.delete(oldest);
    }
  }
}

type Rows = Map<string, { readonly row: Json; readonly time: number }>;
