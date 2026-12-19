import { z } from 'zod';
import { COIN_FACTS_SOURCE_UNSET, COIN_FACTS_UNAVAILABLE, type coinFactsAnswer } from '@intafaced/contracts/trade-coin-facts-procedures';
import {
  FactsError,
  OUTSIDE_FETCH_MS,
  outsideFetch,
  parseJsonKeepingNumbers,
  plainText,
  unsignedFigure,
  type OutsideFetch,
} from './outside-json.js';

export type CoinFacts = z.infer<typeof coinFactsAnswer>;

export interface CoinFactsReader {
  coin(asset: string): Promise<CoinFacts>;
}

export const COIN_FACTS_SOURCES = ['', 'coingecko'] as const;
export type CoinFactsSourceName = (typeof COIN_FACTS_SOURCES)[number];

const COINGECKO = 'https://api.coingecko.com/api/v3';
const COINGECKO_HOME = 'https://www.coingecko.com/';
const MARKETS_TTL_MS = 5 * 60_000;
const MARKETS_STALE_MS = 60 * 60_000;
const DESCRIPTION_TTL_MS = 24 * 60 * 60_000;
const DESCRIPTION_RETRY_MS = 10 * 60_000;
const DESCRIPTION_MAX = 1_200;

const marketRow = z.object({
  id: z.string().min(1),
  symbol: z.string().min(1),
  name: z.string().min(1),
  market_cap: z.unknown(),
  circulating_supply: z.unknown(),
  total_supply: z.unknown(),
  max_supply: z.unknown(),
  last_updated: z.unknown(),
});
type MarketRow = z.infer<typeof marketRow>;
const coinBody = z.object({ description: z.object({ en: z.string().nullish() }).nullish() });

interface Timed<T> {
  at: number;
  value: T;
}

export const unsetCoinFacts: CoinFactsReader = {
  coin: () =>
    Promise.reject(new FactsError('No coin-data source is set (TRADE_COIN_FACTS_SOURCE)', COIN_FACTS_SOURCE_UNSET, 'PRECONDITION_FAILED')),
};

export function coinFactsReader(source: CoinFactsSourceName, deps: { fetch?: OutsideFetch; now?: () => number } = {}): CoinFactsReader {
  return source === 'coingecko' ? coinGeckoFacts(deps) : unsetCoinFacts;
}

export function coinGeckoFacts({
  fetch = outsideFetch,
  now = Date.now,
}: { fetch?: OutsideFetch; now?: () => number } = {}): CoinFactsReader {
  let markets: Timed<ReadonlyMap<string, MarketRow>> | null = null;
  let marketsLoading: Promise<Timed<ReadonlyMap<string, MarketRow>>> | null = null;
  const descriptions = new Map<string, Timed<string | null>>();

  const read = async (path: string): Promise<unknown> => {
    let response: Response;
    try {
      response = await fetch(`${COINGECKO}${path}`, { method: 'GET', signal: AbortSignal.timeout(OUTSIDE_FETCH_MS) });
    } catch (err) {
      throw unavailable(`CoinGecko could not be reached: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (!response.ok) throw unavailable(`CoinGecko answered ${response.status}`);
    try {
      return parseJsonKeepingNumbers(await response.text());
    } catch {
      throw unavailable('CoinGecko answered something that is not JSON');
    }
  };

  const loadMarkets = async (): Promise<Timed<ReadonlyMap<string, MarketRow>>> => {
    const body = await read('/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=1&sparkline=false');
    if (!Array.isArray(body)) throw unavailable('CoinGecko answered no coin list');
    const bySymbol = new Map<string, MarketRow>();
    for (const item of body) {
      const parsed = marketRow.safeParse(item);
      if (!parsed.success) continue;
      const row = parsed.data;
      const symbol = row.symbol.toUpperCase();
      if (!bySymbol.has(symbol)) bySymbol.set(symbol, row);
    }
    if (bySymbol.size === 0) throw unavailable('CoinGecko answered an empty coin list');
    return { at: now(), value: bySymbol };
  };

  const currentMarkets = async (): Promise<Timed<ReadonlyMap<string, MarketRow>>> => {
    if (markets && now() - markets.at < MARKETS_TTL_MS) return markets;
    marketsLoading ??= loadMarkets().finally(() => {
      marketsLoading = null;
    });
    try {
      markets = await marketsLoading;
    } catch (err) {
      if (markets && now() - markets.at < MARKETS_STALE_MS) return markets;
      throw err;
    }
    return markets;
  };

  const description = async (id: string): Promise<string | null> => {
    const kept = descriptions.get(id);
    if (kept && now() - kept.at < DESCRIPTION_TTL_MS) return kept.value;
    try {
      const parsed = coinBody.safeParse(
        await read(
          `/coins/${encodeURIComponent(id)}?localization=false&tickers=false&market_data=false&community_data=false&developer_data=false&sparkline=false`,
        ),
      );
      const en = parsed.success ? parsed.data.description?.en : null;
      const text = en ? shorten(plainText(en)) : null;
      descriptions.set(id, { at: now(), value: text || null });
      return text || null;
    } catch (err) {
      if (kept) return kept.value;
      if (err instanceof FactsError) {
        descriptions.set(id, { at: now() - DESCRIPTION_TTL_MS + DESCRIPTION_RETRY_MS, value: null });
        return null;
      }
      throw err;
    }
  };

  return {
    async coin(raw) {
      const asset = raw.trim();
      const list = await currentMarkets();
      const row = list.value.get(asset.toUpperCase()) ?? thousandsOf(asset, list.value);
      const readAt = new Date(list.at).toISOString();
      if (!row) return { status: 'unknown', asset, readAt, source: { name: 'CoinGecko', url: COINGECKO_HOME } };
      return {
        status: 'known',
        asset,
        name: row.name,
        symbol: row.symbol.toUpperCase(),
        marketCap: unsignedFigure(row.market_cap, { zeroIsUnknown: true }),
        circulatingSupply: unsignedFigure(row.circulating_supply, { zeroIsUnknown: true }),
        totalSupply: unsignedFigure(row.total_supply, { zeroIsUnknown: true }),
        maxSupply: unsignedFigure(row.max_supply, { zeroIsUnknown: true }),
        description: await description(row.id),
        updatedAt:
          typeof row.last_updated === 'string' && Number.isFinite(Date.parse(row.last_updated))
            ? new Date(row.last_updated).toISOString()
            : null,
        readAt,
        source: { name: 'CoinGecko', url: `${COINGECKO_HOME}en/coins/${encodeURIComponent(row.id)}` },
      };
    },
  };
}

function thousandsOf(asset: string, bySymbol: ReadonlyMap<string, MarketRow>): MarketRow | undefined {
  return /^k[A-Z0-9]{2,}$/.test(asset) ? bySymbol.get(asset.slice(1)) : undefined;
}

function shorten(text: string): string {
  if (text.length <= DESCRIPTION_MAX) return text;
  const cut = text.slice(0, DESCRIPTION_MAX);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('.\n'));
  return end > DESCRIPTION_MAX / 3 ? cut.slice(0, end + 1) : `${cut.trimEnd()}…`;
}

function unavailable(message: string): FactsError {
  return new FactsError(message, COIN_FACTS_UNAVAILABLE, 'SERVICE_UNAVAILABLE');
}
