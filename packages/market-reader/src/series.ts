interface Span<Row> {
  fromMs: number;
  toMs: number;
  /** Rows up to here can no longer change. */
  settledMs: number;
  readAtMs: number;
  rows: Row[];
}

interface Held<Row> {
  span: Span<Row> | null;
  usedMs: number;
  busy: Promise<void>;
  failed: { readonly atMs: number; readonly error: unknown } | null;
}

export interface SeriesAsk<Row> {
  readonly key: string;
  readonly startMs: number;
  readonly endMs: number;
  /** A row this old can no longer change. */
  readonly settleMs: number;
  /** A new row comes this long after the last one, and no sooner. */
  readonly everyMs: number;
  /** Answers oldest first. */
  readonly read: (fromMs: number, toMs: number) => Promise<readonly Row[]>;
}

const FRESH_MS = 2_000;
const FAILED_MS = 2_000;
const MOST_SERIES = 800;
const MOST_ROWS = 200_000;

/** Keeps rows by time, so that people who open the same chart share one read and only its newest rows are read again. */
export class SeriesCache<Row> {
  private readonly held = new Map<string, Held<Row>>();

  constructor(
    private readonly timeOf: (row: Row) => number,
    private readonly clock: () => number,
  ) {}

  async rows(ask: SeriesAsk<Row>): Promise<readonly Row[]> {
    const held = this.held.get(ask.key) ?? {
      span: null,
      usedMs: 0,
      busy: Promise.resolve(),
      failed: null,
    };
    held.usedMs = this.clock();
    this.held.set(ask.key, held);
    const turn = held.busy.then(() => this.fill(held, ask));
    held.busy = turn.catch(() => {});
    await turn;
    const found = (held.span?.rows ?? []).filter(
      (row) => this.timeOf(row) >= ask.startMs && this.timeOf(row) <= ask.endMs,
    );
    this.makeRoom(ask.key);
    return found;
  }

  private async fill(held: Held<Row>, ask: SeriesAsk<Row>): Promise<void> {
    const now = this.clock();
    if (held.failed !== null && now - held.failed.atMs < FAILED_MS)
      throw held.failed.error;
    held.failed = null;
    const endMs = Math.min(ask.endMs, now);
    if (endMs < ask.startMs) return;
    try {
      const span = held.span;
      if (span === null) {
        const rows = [...(await ask.read(ask.startMs, endMs))];
        held.span = {
          fromMs: ask.startMs,
          toMs: endMs,
          settledMs: Math.min(endMs, now - ask.settleMs),
          readAtMs: now,
          rows,
        };
        return;
      }
      if (ask.startMs < span.fromMs) {
        this.put(span, {
          fromMs: ask.startMs,
          toMs: span.fromMs,
          rows: await ask.read(ask.startMs, span.fromMs),
        });
        span.fromMs = ask.startMs;
      }
      if (endMs <= span.settledMs || now - span.readAtMs < FRESH_MS) return;
      const last = span.rows.at(-1);
      if (last !== undefined && endMs < this.timeOf(last) + ask.everyMs) return;
      const known = span.rows.findLast(
        (row) => this.timeOf(row) <= span.settledMs,
      );
      const fromMs = known === undefined ? span.fromMs : this.timeOf(known);
      const toMs = Math.max(endMs, span.toMs);
      this.put(span, { fromMs, toMs, rows: await ask.read(fromMs, toMs) });
      span.toMs = toMs;
      span.settledMs = Math.min(toMs, now - ask.settleMs);
      span.readAtMs = now;
    } catch (error) {
      held.failed = { atMs: this.clock(), error };
      throw error;
    }
  }

  private put(
    span: Span<Row>,
    part: {
      readonly fromMs: number;
      readonly toMs: number;
      readonly rows: readonly Row[];
    },
  ): void {
    const times = new Set(part.rows.map(this.timeOf));
    const keeps = (row: Row) => !times.has(this.timeOf(row));
    const older = span.rows.filter(
      (row) => this.timeOf(row) <= part.fromMs && keeps(row),
    );
    const newer = span.rows.filter(
      (row) =>
        this.timeOf(row) >= part.toMs &&
        this.timeOf(row) > part.fromMs &&
        keeps(row),
    );
    span.rows = [...older, ...part.rows, ...newer];
  }

  private makeRoom(keep: string): void {
    let rows = 0;
    for (const { span } of this.held.values()) rows += span?.rows.length ?? 0;
    if (this.held.size <= MOST_SERIES && rows <= MOST_ROWS) return;
    for (const [key, { span }] of [...this.held].sort(
      ([, a], [, b]) => a.usedMs - b.usedMs,
    )) {
      if (key === keep) continue;
      this.held.delete(key);
      rows -= span?.rows.length ?? 0;
      if (this.held.size <= MOST_SERIES && rows <= MOST_ROWS) return;
    }
  }
}
