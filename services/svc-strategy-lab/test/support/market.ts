import http from 'node:http';
import { INTERVAL_MS, type Interval } from '@intafaced/strategy-lab-contract';
import type { CandleRow } from '../../src/fx.js';

const HOUR = 3_600_000;
const MOST_CANDLES = 5_000;
const MOST_RATES = 500;

/**
 * The practice exchange's door to the past (packages/venue-practice/src/past-door.ts), with a market that has already happened. It is as
 * unkind as the real one where that matters: it shows the candle that is still forming, gives out at most 5,000 candles and 500 funding rates
 * at a time, and puts funding a few milliseconds past the hour.
 */
export class Market {
  private readonly server: http.Server;
  url = '';
  down = false;
  /** It takes the question and never answers: every one, or those about funding rates, which stand behind all live prices. */
  silent: 'no' | 'rates' | 'all' = 'no';
  /** Every answer takes this long. */
  slowMs = 0;
  /** And one about funding rates this much longer: it stands behind all live prices. */
  slowRatesMs = 0;
  /** Between the price and the best buyer, and the best seller. */
  gap = 0.5;
  /** Candles that are not given out, by open time. */
  readonly missing = new Set<number>();
  /** Every question, as it came. */
  asked: string[] = [];
  /** Other markets of the same candle length. */
  readonly others = new Map<string, readonly CandleRow[]>();
  /** Markets where a trade has only its own money behind it, and the widest stop that holds there. */
  readonly widestStops = new Map<string, string>();
  /** Funding rates of a market that began on another day than the first one. */
  readonly ownRates = new Map<string, ReadonlyMap<number, string>>();

  constructor(
    readonly coin: string,
    readonly interval: Interval,
    readonly candles: readonly CandleRow[],
    readonly rates: ReadonlyMap<number, string>,
    /** The clock over there. */
    public now: number,
    readonly network: 'mainnet' | 'pretend' = 'pretend',
  ) {
    this.server = http.createServer((req, res) => {
      if (this.down) return void req.socket.destroy();
      const url = new URL(req.url ?? '/', 'http://here');
      this.asked.push(`${url.pathname.slice('/past/'.length)} ${url.searchParams.get('coin') ?? ''}`.trimEnd());
      if (this.silent === 'all' || (this.silent === 'rates' && url.pathname === '/past/funding')) return;
      const answer = this.answer(url);
      setTimeout(
        () =>
          res
            .writeHead(answer === null ? 404 : 200, { 'content-type': 'application/json' })
            .end(JSON.stringify(answer ?? { error: 'not found' })),
        this.slowMs + (url.pathname === '/past/funding' ? this.slowRatesMs : 0),
      );
    });
  }

  async start(): Promise<this> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    const at = this.server.address();
    if (at === null || typeof at === 'string') throw new Error('the market has no port');
    this.url = `http://127.0.0.1:${at.port}`;
    return this;
  }
  stop(): void {
    this.server.closeAllConnections();
    this.server.close();
  }

  private answer(url: URL): object | null {
    if (url.pathname === '/past/coins')
      return { coins: [this.coin, ...this.others.keys()], widestStops: Object.fromEntries(this.widestStops) };
    const coin = url.searchParams.get('coin') ?? '';
    const candles = coin === this.coin ? this.candles : this.others.get(coin);
    if (candles === undefined) return null;
    const [from, to] = [Number(url.searchParams.get('from')), Number(url.searchParams.get('to'))];
    const span = INTERVAL_MS[this.interval];
    switch (url.pathname) {
      case '/past/market': {
        const now = candles.find(([t]) => t <= this.now && this.now < t + span);
        const book =
          now === undefined
            ? { bid: null, ask: null }
            : { bid: (Number(now[1]) - this.gap).toFixed(1), ask: (Number(now[1]) + this.gap).toFixed(1) };
        return { coin, network: this.network, nowMs: this.now, sizeDecimals: coin === 'BTC' ? 5 : 4, ...book };
      }
      case '/past/candles':
        if (url.searchParams.get('interval') !== this.interval) return { rows: [] };
        return {
          rows: candles
            .filter(([t]) => t >= from && t < to && t <= this.now && !this.missing.has(t))
            .slice(-MOST_CANDLES)
            // The candle that is not over yet shows a price that will not stand.
            .map(([t, o, h, l, c, v]) => [t, o, h, l, t + span > this.now ? o : c, v]),
        };
      case '/past/funding': {
        const all = [...(this.ownRates.get(coin) ?? this.rates)]
          .map(([hour, rate]) => [hour + 47, rate] as const)
          .filter(([t]) => t >= from && t < to && t <= this.now);
        const page = all.slice(0, MOST_RATES);
        const last = page.at(-1)?.[0];
        return { rates: page, next: all.length >= MOST_RATES && last !== undefined && last + 1 < to ? last + 1 : null };
      }
      default:
        return null;
    }
  }
}

export const hourly = (from: number, to: number, rate: (hour: number) => string): Map<number, string> => {
  const rates = new Map<number, string>();
  for (let hour = Math.ceil(from / HOUR) * HOUR; hour < to; hour += HOUR) rates.set(hour, rate(hour));
  return rates;
};
