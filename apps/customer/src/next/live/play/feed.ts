/** The real market for the account of this browser: what the page reads of it anyway, for everybody. Nothing here is about an account. */
import { venueChartCandlesReadSchema, type VenueBookRead, type VenueMarketState } from '@intafaced/contracts/trade-venue-door';
import { z } from 'zod';
import type { ApiClient } from '../../../shared/api';
import type { Known, MarketId, Quote } from '../../plug';
import type { Reading } from '../services';
import { has, type Answer, type Store } from '../store';
import type { RealMarket } from './exchange';

const rates = z.object({ value: z.array(z.object({ fundingAt: z.iso.datetime(), rate: z.string(), premium: z.string().nullable() })) });
const HOUR_MS = 3_600_000;
const STEPS_MS: Readonly<Record<string, number>> = { '1m': 60_000, '15m': 900_000, '1h': HOUR_MS, '4h': 4 * HOUR_MS, '1d': 24 * HOUR_MS };
/** As many as our service gives anybody in one answer. */
const MOST_CANDLES = 720;
/** After so long without a word the price isn't one of now. */
const PRICE_LIVES_MS = 60_000;

export interface FeedDeps {
  readonly api: () => ApiClient;
  readonly states: Store<Answer<{ readonly value: { readonly markets: readonly VenueMarketState[] } }>>;
  readonly quotes: Store<Known<Readonly<Record<MarketId, Quote>>>>;
  readonly book: (market: MarketId) => Store<Reading<Pick<VenueBookRead, 'value'>>>;
}

export function marketFeed({ api, states, quotes, book }: FeedDeps): RealMarket {
  const candles: RealMarket['history']['candles'] = async ({ coin, interval, startMs, endMs, signal }) => {
    const step = STEPS_MS[interval];
    if (!step) throw new Error(`no ${interval} candles are read here`);
    const limit = Math.min(MOST_CANDLES, Math.ceil((Date.now() - startMs) / step) + 1);
    const query = { symbol: `${coin}-PERP`, interval, limit: String(limit) };
    const now = await api().rest('/venue/chart-candles', venueChartCandlesReadSchema, { query, signal });
    if (!now.ok) throw new Error(now.message);
    return now.data.value
      .map((c) => ({
        openMs: Date.parse(c.openAt),
        open: c.openPrice,
        high: c.highPrice,
        low: c.lowPrice,
        close: c.closePrice,
        volume: c.baseVolume,
      }))
      .filter(({ openMs }) => openMs >= startMs && openMs <= endMs);
  };
  return {
    markets() {
      const now = states.read();
      return has(now) ? now.value.value.markets : null;
    },
    price(symbol) {
      const now = quotes.read();
      if (now.is !== 'known' && now.is !== 'old') return null;
      const one = now.value[symbol];
      return one ? { mark: one.mark, index: one.index, live: now.is === 'known' && Date.now() - now.at < PRICE_LIVES_MS } : null;
    },
    watchBook(symbol, tell) {
      const source = book(symbol);
      let last: unknown;
      const look = () => {
        const { data, failure, unsure, at } = source.read();
        // Not read yet is no answer.
        if (!data && !failure) return;
        const now = data && !failure && !unsure ? data : null;
        if (now === last) return;
        last = now;
        tell(now && { ...now.value, at });
      };
      const stop = source.watch(look);
      look();
      return stop;
    },
    watch(onChange) {
      const stops = [states.watch(onChange), quotes.watch(onChange)];
      return () => stops.forEach((stop) => stop());
    },
    history: {
      // The far levels of a market aren't public: an order that the nearest ones can't hold fills as far as they reach.
      wideBook: () => Promise.reject(new Error('the far levels aren’t read here')),
      candles,
      async candlesSoFar(want) {
        const rows = await candles(want);
        return { rows, wholeToMs: rows.length > 0 ? want.endMs : 0 };
      },
      async fundingHistory({ coin, startMs, endMs = Infinity, signal }) {
        // TODO(service): a market with a name in front has a published rate too, and our service doesn't take its name here yet.
        if (coin.includes(':')) throw new Error(`the published funding of ${coin} isn’t read here yet`);
        const query = { base: coin, since: new Date(startMs).toISOString() };
        const now = await api().rest('/venue/funding-history', rates, { query, signal });
        if (!now.ok) throw new Error(now.message);
        return now.data.value
          .map(({ fundingAt, rate, premium }) => ({ timeMs: Date.parse(fundingAt), rate, premium }))
          .filter(({ timeMs }) => timeMs <= endMs);
      },
    },
  };
}
