/**
 * The lists of an account that only grow: what it traded, and what holding positions cost. The venue answers a range from its oldest
 * line on and leaves out the newest ones past its limit, so a busy account's whole list takes dozens of questions.
 *
 * Two things make that quicker without a line less. Whoever reads for one person asks for some ranges side by side. And what can't
 * change any more is read once a day: the next time only the first page and what came since are asked for. The first page says whether
 * the venue still tells the same list, and where it doesn't, everything is read again. A list that can't be read to its end is refused,
 * never handed on as if it were whole, and the next try goes on where this one stopped.
 */
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
/** Of all accounts together, 600 bytes each. The list read longest ago goes first. */
const LINES_KEPT_MOST = 100_000;

export interface Line<Row> {
  readonly id: string;
  readonly time: number;
  readonly row: Row;
}
/** From one moment to another, both in it. `to` null: up to now, whatever our own clock says. */
interface Span {
  readonly from: number;
  readonly to: number | null;
}
export interface LongList<Row> {
  /** Whose list it is, and of what. */
  readonly key: string;
  readonly from: number;
  /** One answer holds this many lines at most. A full one may be cut within its last millisecond. */
  readonly cap: number;
  readonly ask: (span: Span) => Promise<readonly Line<Row>[]>;
  /** More lines than one answer holds stand at this moment, so nobody can ask past them. */
  readonly stuck: (at: number) => Error;
  /** From when on a line can still come or change. `now` is never later than the newest line, whatever our own clock says. */
  readonly opens: (lines: readonly Line<Row>[], now: number) => number;
}
export interface LongListsOptions {
  readonly now: () => number;
  /** How many questions wait at once. One: page after page, as the server does it, which shares its allowance out by itself. */
  readonly sideBySide: number;
  /** False: every read starts from nothing. */
  readonly keeps: boolean;
  readonly sleep?: (ms: number) => Promise<void>;
}

/** All lines before `to`, and since when nobody compared every one of them with the venue. */
interface Kept<Row> {
  readonly to: number;
  readonly sinceMs: number;
  readonly lines: readonly Line<Row>[];
}
/** One reading while it runs. */
interface Reading<Row> {
  readonly list: LongList<Row>;
  readonly lines: Map<string, Line<Row>>;
  /** The spans that are here to their last line. */
  readonly whole: (readonly [from: number, to: number])[];
  lost: boolean;
}

export class LongLists<Row> {
  private readonly kept = new Map<string, Kept<Row>>();
  private readonly share: Share | null;

  constructor(private readonly options: LongListsOptions) {
    this.share = options.sideBySide > 1 ? new Share(options) : null;
  }

  /** The oldest line first. */
  async read(list: LongList<Row>): Promise<readonly Line<Row>[]> {
    const base = this.keptOf(list);
    const from = base?.to ?? list.from;
    const reading: Reading<Row> = { list, lines: new Map(), whole: [], lost: false };
    const [told, head] = await Promise.allSettled([
      this.span(reading, { from, to: null }),
      base ? this.ask(list, { from: list.from, to: null }) : null,
    ]);
    let before = base?.lines ?? [];
    if (base && head.status === 'fulfilled' && head.value) {
      const still = stillTold(base, head.value, list.cap);
      if (!still) {
        this.kept.delete(list.key);
        return this.read(list);
      }
      before = still;
    }
    const lines = [...before, ...[...reading.lines.values()].sort((a, b) => a.time - b.time)];
    const reach = told.status === 'fulfilled' ? Number.POSITIVE_INFINITY : reached(from, reading.whole);
    if (this.options.keeps && isWhole(list)) this.keep(list, lines, { reach, sinceMs: base?.sinceMs ?? this.options.now() });
    if (told.status === 'rejected') throw told.reason;
    if (head.status === 'rejected') throw head.reason;
    return lines;
  }

  private keptOf(list: LongList<Row>): Kept<Row> | undefined {
    if (!isWhole(list)) return undefined;
    const kept = this.kept.get(list.key);
    if (!kept || this.options.now() - kept.sinceMs < DAY_MS) return kept;
    this.kept.delete(list.key);
    return undefined;
  }

  private async span(reading: Reading<Row>, { from, to }: Span): Promise<void> {
    if (reading.lost) return;
    const { list, lines, whole } = reading;
    const page = await this.ask(list, { from, to }).catch((error: unknown) => {
      reading.lost = true;
      throw error;
    });
    let [first, last] = [Number.POSITIVE_INFINITY, from];
    for (const one of page.length === list.cap ? page.slice(0, -2).concat(page.slice(-1)) : page) {
      [first, last] = [Math.min(first, one.time), Math.max(last, one.time)];
      lines.set(one.id, one);
    }
    if (page.length < list.cap) {
      whole.push([from, to ?? Number.POSITIVE_INFINITY]);
      return;
    }
    if (last === from) {
      reading.lost = true;
      throw list.stuck(from);
    }
    whole.push([from, last]);
    // To the minute, so that two who ask at the same time ask for the same spans, and share the answers.
    const left = (to ?? Math.floor(this.options.now() / MINUTE_MS) * MINUTE_MS) - last;
    const beside = isWhole(list) ? this.options.sideBySide : 1;
    const many = Math.min(beside, Math.max(1, Math.ceil(left / Math.max(1, last - first))));
    const starts = [...new Set(Array.from({ length: many }, (_, i) => last + Math.floor((left * i) / many)))];
    const parts = await Promise.allSettled(starts.map((start, i) => this.span(reading, { from: start, to: starts[i + 1] ?? to })));
    const lost = parts.find((part) => part.status === 'rejected');
    if (lost) throw lost.reason;
  }

  private async ask(list: LongList<Row>, span: Span): Promise<readonly Line<Row>[]> {
    return this.share && isWhole(list) ? this.share.of(list.cap, () => list.ask(span)) : list.ask(span);
  }

  /** `reach`: every line before it is here. */
  private keep(list: LongList<Row>, lines: readonly Line<Row>[], { reach, sinceMs }: { reach: number; sinceMs: number }): void {
    const known = lines.filter(({ time }) => time < reach);
    const now = Math.min(this.options.now(), known.at(-1)?.time ?? 0);
    // The venue sums old lines up by the day, so what is kept ends where a day does.
    const to = Math.floor(list.opens(known, now) / DAY_MS) * DAY_MS;
    const settled = known.filter(({ time }) => time < to);
    // A short list is one question either way, and another reading of the same list may have come further.
    if (settled.length < list.cap || (this.kept.get(list.key)?.to ?? 0) > to) return;
    this.kept.delete(list.key);
    this.kept.set(list.key, { to, sinceMs, lines: settled });
    let all = [...this.kept.values()].reduce((sum, one) => sum + one.lines.length, 0);
    for (const [key, one] of this.kept) {
      if (all <= LINES_KEPT_MOST) break;
      this.kept.delete(key);
      all -= one.lines.length;
    }
  }
}

/** From the first day on. Only such a list is long enough to be kept and asked for side by side. It never holds up a shorter one. */
const isWhole = ({ from }: { readonly from: number }): boolean => from === 0;

/** Up to where everything from `from` on is here, without a hole. */
function reached(from: number, whole: Reading<unknown>['whole']): number {
  return [...whole].sort(([a], [b]) => a - b).reduce((reach, [start, end]) => (start <= reach ? Math.max(reach, end) : reach), from);
}

/** The kept lines the venue still tells, or null when its first page says anything else. It may stop telling the oldest ones. */
function stillTold<Row>(kept: Kept<Row>, head: readonly Line<Row>[], cap: number): readonly Line<Row>[] | null {
  const first = head.reduce((least, { time }) => Math.min(least, time), Number.POSITIVE_INFINITY);
  const last = head.reduce((most, { time }) => Math.max(most, time), 0);
  const end = head.length < cap ? kept.to : Math.min(kept.to, last);
  const told = new Map(head.filter(({ time }) => time < end).map((one) => [one.id, JSON.stringify(one.row)]));
  const lines = kept.lines.filter(({ time }) => time >= first);
  const same = lines.filter(({ time }) => time < end);
  return same.length === told.size && same.every(({ id, row }) => told.get(id) === JSON.stringify(row)) ? lines : null;
}

/** External: one internet address may ask for a weight of 1,200 a minute, and got twice that in one go (tried on 27 Dec 2026). */
const BURST_WEIGHT = 2_000;
const WEIGHT_PER_MS = 1_000 / MINUTE_MS;
const weightOf = (lines: number): number => 20 + Math.ceil(lines / 20);

/**
 * What whole lists may take of a person's own allowance. The rest is for balances, positions and orders: when the venue refuses one
 * question, all of them have to wait.
 */
class Share {
  private left = BURST_WEIGHT;
  private atMs: number;
  private asking = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(private readonly options: LongListsOptions) {
    this.atMs = options.now();
  }

  async of<Row>(cap: number, ask: () => Promise<readonly Row[]>): Promise<readonly Row[]> {
    if (this.asking >= this.options.sideBySide) await new Promise<void>((go) => this.waiting.push(go));
    else this.asking += 1;
    try {
      await this.take(weightOf(cap));
      const page = await ask();
      this.left += weightOf(cap) - weightOf(page.length);
      return page;
    } finally {
      const next = this.waiting.shift();
      if (next) next();
      else this.asking -= 1;
    }
  }

  private async take(weight: number): Promise<void> {
    const { now, sleep = (ms) => new Promise((go) => setTimeout(go, ms)) } = this.options;
    for (;;) {
      const at = now();
      this.left = Math.min(BURST_WEIGHT, this.left + Math.max(0, at - this.atMs) * WEIGHT_PER_MS);
      this.atMs = at;
      if (this.left >= weight) break;
      await sleep(Math.ceil((weight - this.left) / WEIGHT_PER_MS));
    }
    this.left -= weight;
  }
}
