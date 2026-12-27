import { deflateRawSync, inflateRawSync } from 'node:zlib';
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
  readonly packed: Buffer;
}
/** What no part holds. It is read from its first moment on, and what belongs to the part before it is there to compare. */
interface Gap {
  readonly afterMs: number;
  readonly toMs: number | null;
}

/** 2,000 trades take about 100 KB. */
const MOST_BYTES = 48 * 1024 * 1024;

const pack = (rows: readonly Json[]): Buffer => deflateRawSync(JSON.stringify(rows), { level: 1 });
const unpack = ({ packed }: Part): readonly Json[] => JSON.parse(inflateRawSync(packed).toString('utf8'));

/** The past as the venue lists it, one page after another. `read` gets everything so far, also when a page can't be had. */
export async function walkPast(
  q: PastQuestion,
  { afterMs, toMs }: Gap,
  read?: (rows: readonly Json[], whole: boolean) => void,
): Promise<Json[]> {
  let rows: Json[] = [];
  let edge = 0;
  let startTime = Math.max(afterMs, q.from);
  for (let pages = 1; ; pages += 1) {
    let page: readonly Json[];
    try {
      page = await (toMs === null ? q.ask(startTime) : q.ask(startTime, toMs));
    } catch (error) {
      if (pages > 1) read?.(rows, false);
      throw error;
    }
    const lastMs = page.reduce<number>((last, row) => Math.max(last, q.timeOf(row)), startTime);
    if (pages > 1) rows = rows.filter((row) => q.timeOf(row) !== startTime);
    rows.push(...page);
    if (page.length >= q.cap && lastMs === startTime && page.length > edge) throw q.tooMany(startTime);
    if (page.length < q.cap || lastMs === startTime) {
      if (pages > 1) read?.(rows, true);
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
    private readonly mostBytes = MOST_BYTES,
  ) {}

  /** Every row of it, oldest first. */
  async read(q: PastQuestion): Promise<readonly Json[]> {
    const whole: Gap = { afterMs: q.from - 1, toMs: null };
    const now = this.clock();
    const parts = (this.pasts.get(q.key) ?? []).filter(({ goodUntilMs }) => goodUntilMs > now);
    this.set(q.key, parts);
    if (parts.length === 0) return walkPast(q, whole, (rows, ended) => this.keep(q, whole, rows, ended));

    const held = parts.map((part) => ({ ...part, rows: unpack(part) }));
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
      ...gaps.map(async (gap) => ({ ...gap, rows: await walkPast(q, gap, (rows, ended) => this.keep(q, gap, rows, ended)) })),
    ]);
    const begins = beginMs === null ? [] : at(held[0]?.rows ?? [], beginMs);
    const asBefore =
      beginning.length === begins.length &&
      beginning.every((row, i) => JSON.stringify(row) === begins[i]) &&
      held.every((part) => {
        const next = read.find((gap) => gap.afterMs === part.toMs);
        if (!next) return true;
        const listed = new Set(at(next.rows, part.toMs));
        return at(part.rows, part.toMs).every((row) => listed.has(row));
      });
    if (!asBefore) {
      this.set(q.key, []);
      return walkPast(q, whole, (rows, ended) => this.keep(q, whole, rows, ended));
    }
    return [...held, ...read].sort((a, b) => a.afterMs - b.afterMs).flatMap(({ rows }) => rows);
  }

  /** What took more than one page to read, as far as it is over. Of a read that broke off, the last moment may lack rows. */
  private keep(q: PastQuestion, { afterMs }: Gap, read: readonly Json[], ended: boolean): void {
    const before = this.pasts.get(q.key) ?? [];
    if (q.most !== undefined && read.length >= q.most) return this.set(q.key, []);
    const now = this.clock();
    const brokeMs = ended ? Number.POSITIVE_INFINITY : read.reduce<number>((last, row) => Math.max(last, q.timeOf(row)), afterMs);
    const rows = read.filter((row) => q.timeOf(row) > afterMs && q.timeOf(row) < brokeMs);
    const parts: Part[] = [];
    let from = afterMs;
    for (let i = 0; i < rows.length;) {
      const goodUntilMs = q.goodUntil(q.timeOf(rows[i]!), now);
      let end = i;
      while (end < rows.length && q.goodUntil(q.timeOf(rows[end]!), now) === goodUntilMs) end += 1;
      const toMs = q.timeOf(rows[end - 1]!);
      if (goodUntilMs !== null) parts.push({ afterMs: from, toMs, goodUntilMs, packed: pack(rows.slice(i, end)) });
      from = toMs;
      i = end;
    }
    const isNew = (one: Part) => before.every((other) => one.toMs <= other.afterMs || one.afterMs >= other.toMs);
    this.set(
      q.key,
      [...before, ...parts.filter(isNew)].sort((a, b) => a.afterMs - b.afterMs),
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
