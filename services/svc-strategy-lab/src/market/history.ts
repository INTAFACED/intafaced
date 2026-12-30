import { randomUUID } from 'node:crypto';
import { parseAmount, type Amount } from '@intafaced/money-math';
import { INTERVAL_MS, type CandleSource, type Interval } from '@intafaced/strategy-lab-contract';
import { canonical, sha256 } from '../format/check.js';
import { candleOf, iso, need, type Candle, type CandleRow } from '../fx.js';
import { Refusal } from '../refusal.js';
import { jsonb, type Db, type Sql } from '../store/db.js';
import { VENUE_KEEPS, type Stretch, type Venue } from './venue.js';

const HOUR = 3_600_000;
const DAY = 86_400_000;
/** External: for a few minutes the venue may still list a candle without some of its trades (seen on 26 Dec 2026), and what is kept is kept for good. */
const SETTLED_MS = 15 * 60_000;
/** How long one question waits for a history that is being collected. The front door waits longer than this. */
const COLLECTING_MS = 6_000;
type Network = CandleSource['network'];

/** Candles and funding as one test uses them, with where they came from. */
export interface CandleSet {
  readonly id: string;
  readonly source: CandleSource['source'];
  readonly network: Network;
  readonly coin: string;
  readonly spanMs: number;
  readonly from: number;
  readonly to: number;
  readonly rows: readonly CandleRow[];
  readonly funding: readonly (readonly [number, string])[];
  readonly sizeDecimals: number;
  readonly sha256: string;
}

export const candlesOf = (set: CandleSet): Candle[] => set.rows.map(candleOf);
export const fundingOf = (...sets: readonly CandleSet[]): Map<number, Amount> =>
  new Map(sets.flatMap((s) => s.funding.map(([hour, rate]) => [hour, parseAmount(rate)] as const)));
/** Where a stored set came from, without reading its candles. */
export async function sourceById(db: Db, id: string): Promise<CandleSource> {
  const [r] = await db<CandleSource[]>`SELECT source, network, candle_count AS candles, sha256 FROM candle_sets WHERE id = ${id}`;
  if (r === undefined) throw new Error('lab.candle_set_gone');
  return { ...r };
}

interface Market {
  readonly network: Network;
  readonly coin: string;
  readonly interval: Interval;
}

/** Every candle has to be there. A hole is named, never filled. */
export function refuseHoles(rows: readonly CandleRow[], { from, to }: Stretch, interval: Interval): void {
  const span = INTERVAL_MS[interval];
  const holes: { from: number; to: number }[] = [];
  const have = new Set(rows.map((r) => r[0]));
  for (let t = from; t < to; t += span) {
    if (have.has(t)) continue;
    const last = holes[holes.length - 1];
    if (last !== undefined && last.to === t) last.to = t + span;
    else holes.push({ from: t, to: t + span });
  }
  if (holes.length === 0) return;
  let best = { from, to: from };
  let start = from;
  for (const hole of [...holes, { from: to, to }]) {
    if (hole.from - start > best.to - best.from) best = { from: start, to: hole.from };
    start = hole.to;
  }
  const named = holes
    .slice(0, 3)
    .map((h) => `${iso(h.from)} to ${iso(h.to)}`)
    .join(', ');
  throw new Refusal(
    'lab.candles_missing',
    `${holes.length} hole${holes.length === 1 ? '' : 's'} in the ${interval} candles: ${named}${holes.length > 3 ? ' and more' : ''}. Nothing is filled in. The longest stretch without a hole is ${iso(best.from)} to ${iso(best.to)}`,
  );
}

/** A rough time, as somebody would say it. */
export const inWords = (seconds: number): string =>
  seconds < 90 ? `about ${Math.max(10, Math.ceil(seconds / 10) * 10)} seconds` : `about ${Math.round(seconds / 60)} minutes`;

/** A first test is seldom about more than this: 5,000 candles of an hour. */
const USUAL_HOURS = 5_000;

export class History {
  /**
   * What takes long are the hourly funding rates, 500 at a time behind all live prices. So the time left is their hours times what an hour took
   * lately, in milliseconds. To begin with: 5,000 hours took 246 seconds beside a whole busy stack (30 Dec 2026).
   */
  private msPerHour = 50;
  /** Hours still to come, for each coin whose rates are being fetched. */
  private readonly hoursLeft = new Map<string, number>();
  /** One collection for each market at a time, shared by everybody who waits for it. */
  private readonly collecting = new Map<string, Promise<void>>();

  constructor(
    private readonly sql: Sql,
    private readonly venue: Venue,
  ) {}

  /** The first whole UTC day the public history still has for a candle length. */
  static earliestDay(interval: Interval, now: number): number {
    return Math.ceil((now - (VENUE_KEEPS - 1) * INTERVAL_MS[interval]) / DAY) * DAY;
  }

  /** The first day a new period can start on: what the venue still has, or what we have kept from before, if nothing is missing in between. */
  async earliest(market: Market, now: number): Promise<number> {
    const { interval } = market;
    const published = History.earliestDay(interval, now);
    const kept = await this.kept(market);
    return kept !== null && kept.to >= published ? Math.min(published, Math.ceil(kept.from / DAY) * DAY) : published;
  }

  /** Roughly how long a first test on this coin would wait. 0: what it needs is here, or comes in a moment. */
  async firstWait(coin: string, interval: Interval): Promise<number> {
    const [row] = await this.sql<{ rates: string | null; candles: string | null }[]>`
      SELECT (SELECT max(to_ms - from_ms) FROM funding_known WHERE coin = ${coin})::text AS rates,
             (SELECT max(to_ms - from_ms) FROM candles_known WHERE coin = ${coin} AND span_ms = ${INTERVAL_MS[interval]})::text AS candles`;
    const wanted = Math.min(USUAL_HOURS, (VENUE_KEEPS * INTERVAL_MS[interval]) / HOUR);
    const missing = Math.max(0, wanted - Math.min(Number(row?.rates ?? 0), Number(row?.candles ?? 0)) / HOUR);
    const seconds = Math.ceil((missing * this.msPerHour) / 1_000);
    return seconds < 10 ? 0 : seconds;
  }

  /** All the whole days there are now, however long it takes. Nothing is given out: they are there when somebody asks. */
  async readAll(coin: string, interval: Interval): Promise<void> {
    for (;;) {
      const { time: now, network } = await this.venue.market(coin);
      const last = Math.floor((now - SETTLED_MS) / DAY) * DAY;
      try {
        await this.read(coin, interval, [await this.earliest({ network, coin, interval }, now), last]);
        return;
      } catch (error) {
        // `read` has waited for some seconds by then, and the collecting goes on.
        if (!(error instanceof Refusal) || error.code !== 'lab.collecting') throw error;
      }
    }
  }

  /** Candles and funding of a period of whole days, split at `cuts`, checked and ready to be stored. */
  async read(coin: string, interval: Interval, cuts: readonly number[]): Promise<CandleSet[]> {
    const [first, last] = [need(cuts[0]), need(cuts[cuts.length - 1])];
    const span = INTERVAL_MS[interval];
    const { time: now, sizeDecimals, network } = await this.venue.market(coin);
    if (last > now - SETTLED_MS)
      throw new Refusal(
        'lab.period_invalid',
        `the period ends on ${iso(last).slice(0, 10)}, and that is not over yet, or only for a few minutes`,
      );
    const market = { network, coin, interval };
    const earliest = await this.earliest(market, now);
    if (first < earliest)
      throw new Refusal(
        'lab.period_too_early',
        `the venue's public history of ${interval} candles begins on ${iso(earliest).slice(0, 10)}. Start later, or use longer candles`,
      );
    // Both at once: a first history takes a minute, and nobody should wait for two in a row.
    const [rows, funding] = await Promise.all([
      this.candles(market, { from: first, to: last }, now),
      // With the hour in which the last candle ends: what is held to the end pays it.
      this.fundingRates(market, { from: first, to: last + HOUR }),
    ]);
    refuseHoles(rows, { from: first, to: last }, interval);
    return cuts.slice(0, -1).map((a, i) => {
      const b = need(cuts[i + 1]);
      const part = { candles: rows.filter((r) => r[0] >= a && r[0] < b), funding: funding.filter(([hour]) => hour >= a && hour <= b) };
      return {
        id: randomUUID(),
        source: 'hyperliquid public history',
        network,
        coin,
        spanMs: span,
        from: a,
        to: b,
        rows: part.candles,
        funding: part.funding,
        sizeDecimals,
        sha256: sha256(canonical({ coin, interval, sizeDecimals, ...part })),
      };
    });
  }

  private async kept({ network, coin, interval }: Market): Promise<Stretch | null> {
    const [row] = await this.sql<{ from_ms: bigint; to_ms: bigint }[]>`
      SELECT from_ms, to_ms FROM candles_known WHERE network = ${network} AND coin = ${coin} AND span_ms = ${INTERVAL_MS[interval]}`;
    return row === undefined ? null : { from: Number(row.from_ms), to: Number(row.to_ms) };
  }

  /** From our own copy. A closed candle never changes, so each is asked for once, for everybody, and stays when the venue forgets it. */
  private async candles(market: Market, { from, to }: Stretch, now: number): Promise<CandleRow[]> {
    const { network, coin, interval } = market;
    const span = INTERVAL_MS[interval];
    const known = async (): Promise<boolean> => {
      const kept = await this.kept(market);
      return kept !== null && kept.from <= from && kept.to >= to;
    };
    const work = (): Promise<void> => this.collectCandles(market, { from, to }, now);
    await this.collected({ key: `${network} ${coin} ${interval}`, coin }, known, work);
    const rows = await this.sql<{ open_ms: bigint; o: string; h: string; l: string; c: string; v: string }[]>`
      SELECT open_ms, o, h, l, c, v FROM candles
       WHERE network = ${network} AND coin = ${coin} AND span_ms = ${span} AND open_ms >= ${from} AND open_ms < ${to} ORDER BY open_ms`;
    return rows.map((r) => [Number(r.open_ms), r.o, r.h, r.l, r.c, r.v]);
  }

  /**
   * Waits a moment for what is being collected, and then tells the caller to come back: it goes on without them. Whoever comes for another
   * stretch of the same market waits for the one that is on its way, and then asks for theirs.
   */
  private async collected(
    { key, coin }: { readonly key: string; readonly coin: string },
    known: () => Promise<boolean>,
    work: () => Promise<void>,
  ): Promise<void> {
    const until = Date.now() + COLLECTING_MS;
    while (!(await known())) {
      let going = this.collecting.get(key);
      if (going === undefined) {
        going = work().finally(() => this.collecting.delete(key));
        going.catch(() => undefined);
        this.collecting.set(key, going);
      }
      let timer: NodeJS.Timeout | undefined;
      const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), Math.max(0, until - Date.now()))));
      const first = await Promise.race([going, late]).finally(() => clearTimeout(timer));
      if (first === 'late') throw this.comeBack(coin);
    }
  }

  private comeBack(coin: string): Refusal {
    const left = this.hoursLeft.get(coin);
    const waitSeconds = left === undefined ? undefined : Math.max(5, Math.ceil((left * this.msPerHour) / 1_000));
    return new Refusal(
      'lab.collecting',
      `the past prices of ${coin} are being fetched, and that happens only once. ${waitSeconds === undefined ? 'It takes a moment more' : `It takes ${inWords(waitSeconds)} more`}; ask again then`,
      waitSeconds === undefined ? {} : { waitSeconds },
    );
  }

  /** Grows the one known stretch until it covers the wish. Each page and the new edge are one transaction. */
  private async collectCandles(market: Market, wish: Stretch, now: number): Promise<void> {
    const had = await this.kept(market);
    if (had === null) return this.collectFrom(null, market, { ...wish, now });
    try {
      await this.collectFrom(had, market, { ...wish, now });
    } catch (error) {
      // The hole may lie between what we have and what was asked for. Then the asked period is kept by itself.
      if (!(error instanceof Refusal) || error.code !== 'lab.candles_missing') throw error;
      await this.collectFrom(null, market, { ...wish, now });
    }
  }

  private async collectFrom(
    before: Stretch | null,
    { network, coin, interval }: Market,
    { from, to, now }: Stretch & { readonly now: number },
  ): Promise<void> {
    const span = INTERVAL_MS[interval];
    let had = before;
    // The venue has forgotten what came after our stretch, so it can never be joined to anything new.
    if (had !== null && had.to < History.earliestDay(interval, now) && from > had.to) had = null;
    const [begin, end] = had === null ? [from, to] : [Math.min(from, had.from), Math.max(to, had.to)];
    const missing =
      had === null
        ? [{ a: begin, b: end }]
        : [
            { a: begin, b: had.from },
            { a: had.to, b: end },
          ].filter(({ a, b }) => a < b);
    for (const { a, b } of missing) {
      for (let at = a; at < b; at += VENUE_KEEPS * span) {
        const upTo = Math.min(b, at + VENUE_KEEPS * span);
        const rows = await this.venue.candles(coin, interval, { from: at, to: upTo });
        // One that lags or is late can leave candles out. A hole is said and never kept: whoever asks again has it read again.
        refuseHoles(rows, { from: at, to: upTo }, interval);
        await this.sql.begin(async (tx) => {
          for (let i = 0; i < rows.length; i += 5_000)
            await tx`INSERT INTO candles ${tx(rows.slice(i, i + 5_000).map(([open_ms, o, h, l, c, v]) => ({ network, coin, span_ms: span, open_ms, o, h, l, c, v })))} ON CONFLICT DO NOTHING`;
          // Written only when it touches the stretch, so the stretch itself never has a hole.
          if (had === null) {
            had = { from: at, to: upTo };
            await tx`INSERT INTO candles_known (network, coin, span_ms, from_ms, to_ms) VALUES (${network}, ${coin}, ${span}, ${at}, ${upTo})
                     ON CONFLICT (network, coin, span_ms) DO UPDATE SET from_ms = excluded.from_ms, to_ms = excluded.to_ms`;
          } else if (at === had.to || upTo === had.from) {
            had = { from: Math.min(had.from, at), to: Math.max(had.to, upTo) };
            await tx`UPDATE candles_known SET from_ms = ${had.from}, to_ms = ${had.to} WHERE network = ${network} AND coin = ${coin} AND span_ms = ${span}`;
          }
        });
      }
    }
  }

  /** The same for funding rates. An hour the venue has no rate for stays without one, and the result says so. */
  private async fundingRates(market: Pick<Market, 'network' | 'coin'>, { from, to }: Stretch): Promise<[number, string][]> {
    const { network, coin } = market;
    const known = async (): Promise<boolean> => {
      const [row] = await this.sql<{ from_ms: bigint; to_ms: bigint }[]>`
        SELECT from_ms, to_ms FROM funding_known WHERE network = ${network} AND coin = ${coin}`;
      return row !== undefined && Number(row.from_ms) <= from && Number(row.to_ms) >= to;
    };
    await this.collected({ key: `${network} ${coin} funding`, coin }, known, () =>
      this.collect(market, { from, to }).finally(() => this.hoursLeft.delete(coin)),
    );
    const rows = await this.sql<{ hour_ms: bigint; rate: string }[]>`
      SELECT hour_ms, trim_scale(rate)::text AS rate FROM funding_rates
       WHERE network = ${network} AND coin = ${coin} AND hour_ms >= ${from} AND hour_ms < ${to} ORDER BY hour_ms`;
    return rows.map((r) => [Number(r.hour_ms), r.rate]);
  }

  /** Grows the one known stretch until it covers the wish. Each page and the new edge are one transaction. */
  private async collect({ network, coin }: Pick<Market, 'network' | 'coin'>, { from, to }: Stretch): Promise<void> {
    const edge = async (): Promise<Stretch | null> => {
      const [row] = await this.sql<
        { from_ms: bigint; to_ms: bigint }[]
      >`SELECT from_ms, to_ms FROM funding_known WHERE network = ${network} AND coin = ${coin}`;
      return row === undefined ? null : { from: Number(row.from_ms), to: Number(row.to_ms) };
    };
    const store = (tx: Db, rates: readonly (readonly [number, string])[]) =>
      rates.length === 0
        ? Promise.resolve()
        : tx`INSERT INTO funding_rates ${tx(rates.map(([hour, rate]) => ({ network, coin, hour_ms: hour, rate })))} ON CONFLICT DO NOTHING`;

    const had = await edge();
    /** One page, timed, with what is left after it. */
    const page = async (at: number, end: number, after: number) => {
      this.hoursLeft.set(coin, (end - at) / HOUR + after);
      const began = performance.now();
      const got = await this.venue.fundingPage(coin, at, end);
      const hours = ((got.next ?? end) - at) / HOUR;
      this.hoursLeft.set(coin, (end - at) / HOUR - hours + after);
      // A short page says little about the pace: it takes as long as a full one.
      if (hours >= 100) this.msPerHour = (this.msPerHour + (performance.now() - began) / hours) / 2;
      return got;
    };
    // Before the known stretch: read whole, then joined to it at once, so the stretch never has a hole.
    if (had !== null && from < had.from) {
      let at = from;
      const found: (readonly [number, string])[] = [];
      for (;;) {
        const { rates, next } = await page(at, had.from, Math.max(0, to - had.to) / HOUR);
        found.push(...rates);
        if (next === null) break;
        at = next;
      }
      await this.sql.begin(async (tx) => {
        for (let i = 0; i < found.length; i += 5_000) await store(tx, found.slice(i, i + 5_000));
        await tx`UPDATE funding_known SET from_ms = least(from_ms, ${from}) WHERE network = ${network} AND coin = ${coin}`;
      });
    }
    let at = had?.to ?? from;
    while (at < to) {
      const { rates, next } = await page(at, to, 0);
      // A rate shows up a moment after its hour, and later on a server that lags. Only when that is over does a missing one count as missing.
      const lastHour = Math.ceil(to / HOUR) * HOUR - HOUR;
      const mayCome = Date.now() - lastHour < SETTLED_MS && Date.now() >= lastHour && !rates.some(([hour]) => hour === lastHour);
      const reached = next !== null ? Math.floor(next / HOUR) * HOUR : mayCome ? Math.max(at, lastHour) : to;
      const now = at;
      await this.sql.begin(async (tx) => {
        await store(tx, rates);
        await tx`INSERT INTO funding_known (network, coin, from_ms, to_ms) VALUES (${network}, ${coin}, ${now}, ${reached})
                 ON CONFLICT (network, coin) DO UPDATE SET to_ms = greatest(funding_known.to_ms, excluded.to_ms)`;
      });
      if (next === null) break;
      at = next;
    }
  }
}

export async function storeCandleSet(tx: Db, s: CandleSet): Promise<void> {
  await tx`
    INSERT INTO candle_sets (id, source, network, coin, span_ms, from_ms, to_ms, candles, candle_count, funding, size_decimals, sha256)
    VALUES (${s.id}, ${s.source}, ${s.network}, ${s.coin}, ${s.spanMs}, ${s.from}, ${s.to}, ${jsonb(tx, s.rows)}, ${s.rows.length}, ${jsonb(tx, s.funding)}, ${s.sizeDecimals}, ${s.sha256})`;
}

interface SetRow {
  id: string;
  source: CandleSet['source'];
  network: Network;
  coin: string;
  span_ms: bigint;
  from_ms: bigint;
  to_ms: bigint;
  candles: CandleRow[];
  funding: [number, string][];
  size_decimals: number;
  sha256: string;
}
export async function loadCandleSet(db: Db, id: string): Promise<CandleSet> {
  const [r] = await db<SetRow[]>`SELECT * FROM candle_sets WHERE id = ${id}`;
  if (r === undefined) throw new Error('lab.candle_set_gone');
  return {
    id: r.id,
    source: r.source,
    network: r.network,
    coin: r.coin,
    spanMs: Number(r.span_ms),
    from: Number(r.from_ms),
    to: Number(r.to_ms),
    rows: r.candles,
    funding: r.funding,
    sizeDecimals: r.size_decimals,
    sha256: r.sha256,
  };
}
