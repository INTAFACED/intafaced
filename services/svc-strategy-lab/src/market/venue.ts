import { z } from 'zod';
import { parseAmount, type Amount } from '@intafaced/money-math';
import { INTERVAL_MS, type CandleSource, type Interval } from '@intafaced/strategy-lab-contract';
import { iso, type CandleRow } from '../fx.js';
import { Refusal, messageOf } from '../refusal.js';

const HOUR = 3_600_000;
/** External: the exchange gives out this many candles of each length, and not one older. */
export const VENUE_KEEPS = 5_000;
/**
 * What we ask stands in line behind everything a person looks at, and after a start of the exchange that takes minutes (seen on 30 Dec 2026).
 * Giving up would lose the place in the line. An exchange that is not there at all is noticed at once. External: Node itself gives up after
 * 300 seconds without an answer.
 */
const ANSWER_MS = 290_000;
const LOOK_MS = 8_000;

const price = z.string().regex(/^\d+(\.\d+)?$/);
const signed = z.string().regex(/^-?\d+(\.\d+)?$/);
const ms = z.number().int();
/** `widestStops`: an exchange from before it knew them leaves them out. */
const coinsSchema = z.object({ coins: z.array(z.string()), widestStops: z.record(z.string(), price).default({}) });
export type Listed = z.infer<typeof coinsSchema>;
const marketSchema = z.object({
  coin: z.string(),
  network: z.enum(['mainnet', 'pretend']),
  nowMs: ms,
  sizeDecimals: z.number().int().min(0).max(18),
  bid: price.nullable(),
  ask: price.nullable(),
});
const candlesSchema = z.object({ rows: z.array(z.tuple([ms, price, price, price, price, price])) });
const fundingSchema = z.object({ rates: z.array(z.tuple([ms, signed])), next: ms.nullable() });

export interface MarketNow {
  readonly network: CandleSource['network'];
  /** By the clock of the practice exchange. */
  readonly time: number;
  /** Decimals the venue allows in a size. */
  readonly sizeDecimals: number;
  readonly bid: Amount | null;
  readonly ask: Amount | null;
}

/** From this moment up to but not including the other. */
export interface Stretch {
  readonly from: number;
  readonly to: number;
}
/** `now`: a strategy that trades waits for it, so it goes before what anybody only reads. */
interface Urgent {
  readonly now?: true;
}

/**
 * The past of the real market, as the practice exchange on this machine reads it (packages/venue-practice/src/past-door.ts). The lab itself
 * reaches no exchange: there is one reader for this internet address, and live prices go first there.
 */
export class Venue {
  constructor(private readonly url: string) {}

  private async ask<T>(
    path: string,
    query: Record<string, string>,
    { schema, within }: { schema: z.ZodType<T>; within: number },
  ): Promise<T> {
    let answer: unknown;
    let status = 0;
    try {
      const response = await fetch(`${this.url}/past/${path}?${new URLSearchParams(query)}`, {
        redirect: 'error',
        signal: AbortSignal.timeout(within),
      });
      ({ status } = response);
      answer = await response.json();
    } catch (error) {
      throw new Refusal('lab.source_down', `the reader of past prices did not answer (${messageOf(error)}). Ask again in a moment`);
    }
    if (status === 404) throw new Refusal('lab.market_unknown', `there is no market called ${query.coin ?? ''} here`);
    if (status !== 200) throw new Refusal('lab.source_down', 'past prices cannot be read right now. Ask again in a moment');
    const read = schema.safeParse(answer);
    if (!read.success) throw new Refusal('lab.source_wrong', `the ${path} came in a way the lab does not know`);
    return read.data;
  }

  /** Every market that is listed now, by the exchange's own names. */
  async coins(): Promise<Listed> {
    return this.ask('coins', {}, { schema: coinsSchema, within: LOOK_MS });
  }

  async market(coin: string, { now }: Urgent = {}): Promise<MarketNow> {
    const got = await this.ask('market', { coin, ...(now && { now: '1' }) }, { schema: marketSchema, within: LOOK_MS });
    if (got.coin !== coin) throw new Refusal('lab.source_wrong', 'the answer is about another market');
    const amount = (text: string | null): Amount | null => (text === null ? null : parseAmount(text));
    return { network: got.network, time: got.nowMs, sizeDecimals: got.sizeDecimals, bid: amount(got.bid), ask: amount(got.ask) };
  }

  /** Candles that opened from `from` up to but not including `to`, at most 5,000. The caller asks only for closed ones. */
  async candles(coin: string, interval: Interval, { from: fromMs, to: toMs, now }: Stretch & Urgent): Promise<CandleRow[]> {
    const span = INTERVAL_MS[interval];
    const got = await this.ask(
      'candles',
      { coin, interval, from: String(fromMs), to: String(toMs), ...(now && { now: '1' }) },
      { schema: candlesSchema, within: ANSWER_MS },
    );
    const rows = new Map<number, CandleRow>();
    for (const row of got.rows) {
      const [t, open, high, low, close] = row;
      if (t < fromMs || t >= toMs) continue;
      const [o, h, l, c] = [parseAmount(open), parseAmount(high), parseAmount(low), parseAmount(close)];
      if (t % span !== 0 || rows.has(t) || l <= 0n || l > o || l > c || h < o || h < c)
        throw new Refusal('lab.source_wrong', `the candle of ${iso(t)} makes no sense`);
      rows.set(t, row);
    }
    return [...rows.values()].sort((a, b) => a[0] - b[0]);
  }

  /** One page of hourly funding rates from `fromMs` on, before `toMs`. `next`: where to go on, or null when that was all. */
  async fundingPage(
    coin: string,
    fromMs: number,
    toMs: number,
  ): Promise<{ readonly rates: readonly (readonly [hour: number, rate: string])[]; readonly next: number | null }> {
    const got = await this.ask('funding', { coin, from: String(fromMs), to: String(toMs) }, { schema: fundingSchema, within: ANSWER_MS });
    // External: a rate is written down a few milliseconds after its hour.
    const rates = new Map(got.rates.map(([time, rate]) => [Math.round(time / HOUR) * HOUR, rate] as const));
    if (got.next !== null && got.next <= fromMs) throw new Refusal('lab.source_wrong', 'the funding rates do not go on');
    return { rates: [...rates].filter(([hour]) => hour >= fromMs && hour < toMs), next: got.next };
  }
}
