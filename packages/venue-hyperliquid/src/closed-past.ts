import type { Json } from './wire-json.js';

/** One kind of past of one account, since one moment. A venue lists it oldest first and a page at a time. */
export interface PastQuestion {
  /** Whose past it is, which one, and since when. */
  readonly key: string;
  readonly from: number;
  /** Rows from `startTime` on. With `endTime` none after it. */
  ask(startTime: number, endTime?: number): Promise<readonly Json[]>;
  timeOf(row: Json): number;
  /** A page with fewer rows than this is the last one. */
  readonly cap: number;
  /** More rows than one page holds at the same moment can't be read. */
  tooMany(timeMs: number): Error;
  /** Until when a row of this moment stays as it is. Null: it can still change. */
  goodUntil(timeMs: number, nowMs: number): number | null;
  /** The venue lists this many rows and then lets go of the oldest, so of such a past nothing is kept. */
  readonly most?: number;
}

/** Every row after `afterMs` and up to `toMs`. */
interface Part {
  readonly afterMs: number;
  readonly toMs: number;
  readonly goodUntilMs: number;
  readonly packed: Uint8Array;
}
/** What no part holds. It is read from its first moment on, and what belongs to the part before it is there to compare. */
interface Gap {
  readonly afterMs: number;
  readonly toMs: number | null;
}

export interface Packing {
  pack(text: string): Uint8Array;
  unpack(packed: Uint8Array): string;
}

interface Read {
  readonly rows: readonly Json[];
  /** False: the next page couldn't be had. */
  readonly ended: boolean;
}

/** 2,000 trades take about 100 KB. */
const MOST_BYTES = 48 * 1024 * 1024;

/** The past as the venue lists it, one page after another. `read` gets everything so far, also when a page can't be had. */
export async function walkPast(q: PastQuestion, { afterMs, toMs }: Gap, read?: (sofar: Read) => void): Promise<Json[]> {
  let rows: Json[] = [];
  let edge = 0;
  let startTime = Math.max(afterMs, q.from);
  for (let pages = 1; ; pages += 1) {
    let page: readonly Json[];
    try {
      page = await (toMs === null ? q.ask(startTime) : q.ask(startTime, toMs));
    } catch (error) {
      if (pages > 1) read?.({ rows, ended: false });
      throw error;
    }
    const lastMs = page.reduce<number>((last, row) => Math.max(last, q.timeOf(row)), startTime);
    if (pages > 1) rows = rows.filter((row) => q.timeOf(row) !== startTime);
    rows.push(...page);
    if (page.length >= q.cap && lastMs === startTime && page.length > edge) throw q.tooMany(startTime);
    if (page.length < q.cap || lastMs === startTime) {
      if (pages > 1) read?.({ rows, ended: true });
      return rows;
    }
    edge = page.filter((row) => q.timeOf(row) === lastMs).length;
    startTime = lastMs;
  }
}

/**
 * What is over in an account's past. A venue doesn't change it, so it is asked for once: after that only what came since, and what still can
 * change. Each time the beginning of the past and the rows where a kept part ends are read again beside that. When the venue doesn't list
 * exactly the same there any more, nothing kept is used and all of it is read anew.
 */
export class ClosedPast {
  private readonly pasts = new Map<string, readonly Part[]>();
  private bytes = 0;

  constructor(
    private readonly clock: () => number,
    private readonly packing: Packing,
    private readonly mostBytes = MOST_BYTES,
  ) {}

  /** Every row of it, oldest first. */
  async read(q: PastQuestion): Promise<readonly Json[]> {
    const whole: Gap = { afterMs: q.from - 1, toMs: null };
    const now = this.clock();
    const parts = (this.pasts.get(q.key) ?? []).filter(({ goodUntilMs }) => goodUntilMs > now);
    this.set(q.key, parts);
    if (parts.length === 0) return walkPast(q, whole, (sofar) => this.keep(q, whole, sofar));

    const held = parts.map((part) => ({ ...part, rows: this.unpacked(part) }));
    const gaps: Gap[] = [];
    let afterMs = whole.afterMs;
    for (const part of parts) {
      if (part.afterMs > afterMs) gaps.push({ afterMs, toMs: part.afterMs });
      afterMs = part.toMs;
    }
    gaps.push({ afterMs, toMs: null });

    const at = (rows: readonly Json[], timeMs: number) => rows.filter((row) => q.timeOf(row) === timeMs).map((row) => JSON.stringify(row));
    const beginMs = held[0]?.afterMs === whole.afterMs && held[0].rows[0] !== undefined ? q.timeOf(held[0].rows[0]) : null;
    const [beginning, ...read] = await Promise.all([
      beginMs === null ? [] : q.ask(q.from, beginMs),
      ...gaps.map(async (gap) => ({ ...gap, rows: await walkPast(q, gap, (sofar) => this.keep(q, gap, sofar)) })),
    ]);
    const begins = beginMs === null ? [] : at(held[0]?.rows ?? [], beginMs);
    let asBefore = beginning.length === begins.length && beginning.every((row, i) => JSON.stringify(row) === begins[i]);
    // the rows where a kept part ends come with what follows it, so each of them is told once
    const told = held.map((part) => {
      const next = read.find((gap) => gap.afterMs === part.toMs);
      if (!next) return part;
      const listed = new Set(at(next.rows, part.toMs));
      asBefore &&= at(part.rows, part.toMs).every((row) => listed.has(row));
      return { ...part, rows: part.rows.filter((row) => q.timeOf(row) !== part.toMs) };
    });
    if (!asBefore) {
      this.set(q.key, []);
      return walkPast(q, whole, (sofar) => this.keep(q, whole, sofar));
    }
    return [...told, ...read].sort((a, b) => a.afterMs - b.afterMs).flatMap(({ rows }) => rows);
  }

  private unpacked({ packed }: Part): readonly Json[] {
    return JSON.parse(this.packing.unpack(packed));
  }

  /** What took more than one page to read, as far as it is over. Of a read that broke off, the last moment may lack rows. */
  private keep(q: PastQuestion, { afterMs }: Gap, { rows, ended }: Read): void {
    const before = this.pasts.get(q.key) ?? [];
    if (q.most !== undefined && rows.length >= q.most) return this.set(q.key, []);
    const now = this.clock();
    const brokeMs = ended ? Number.POSITIVE_INFINITY : rows.reduce<number>((last, row) => Math.max(last, q.timeOf(row)), afterMs);
    const spans: { afterMs: number; toMs: number; goodUntilMs: number | null; rows: Json[] }[] = [];
    for (const row of rows) {
      const timeMs = q.timeOf(row);
      if (timeMs <= afterMs || timeMs >= brokeMs) continue;
      const goodUntilMs = q.goodUntil(timeMs, now);
      const last = spans.at(-1);
      if (last !== undefined && timeMs < last.toMs) return;
      if (last?.goodUntilMs === goodUntilMs) {
        last.rows.push(row);
        last.toMs = timeMs;
      } else spans.push({ afterMs: last?.toMs ?? afterMs, toMs: timeMs, goodUntilMs, rows: [row] });
    }
    const parts = spans.flatMap(({ goodUntilMs, rows: over, ...span }): Part[] =>
      goodUntilMs === null || before.some((other) => span.toMs > other.afterMs && span.afterMs < other.toMs)
        ? []
        : [{ ...span, goodUntilMs, packed: this.packing.pack(JSON.stringify(over)) }],
    );
    this.set(
      q.key,
      [...before, ...parts].sort((a, b) => a.afterMs - b.afterMs),
    );
  }

  /** The past used last stands last, and the first ones go when there is no more room. */
  private set(key: string, parts: readonly Part[]): void {
    const size = (all: readonly Part[]) => all.reduce((sum, { packed }) => sum + packed.byteLength, 0);
    this.bytes += size(parts) - size(this.pasts.get(key) ?? []);
    this.pasts.delete(key);
    if (parts.length > 0) this.pasts.set(key, parts);
    for (const [other, old] of this.pasts) {
      if (this.bytes <= this.mostBytes) return;
      this.bytes -= size(old);
      this.pasts.delete(other);
    }
  }
}
