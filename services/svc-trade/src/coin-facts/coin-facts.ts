/**
 * A coin's public facts for the desk's asset panel (record `TRADE_COIN_FACTS`): market cap, circulating,
 * total and maximum supply and a short description, read from CoinPaprika's free public API, which needs no sign-up.
 * svc-trade reads it, never the browser. Every figure is the source's own, kept as the decimal text it sent; a figure it
 * leaves out is null and a coin it does not know is `unknown`. A read that fails refuses `trade.coin_facts_unread`.
 */
import type { CoinFacts } from '@intafaced/contracts/trade-coin-facts-procedures';

export const COIN_FACTS_UNREAD = 'trade.coin_facts_unread' as const;

export class CoinFactsError extends Error {
  readonly code = COIN_FACTS_UNREAD;
  constructor(message: string) {
    super(message);
    this.name = 'CoinFactsError';
  }
}

export const COINPAPRIKA_API_BASE = 'https://api.coinpaprika.com/v1';
const SOURCE_NAME = 'CoinPaprika';
const SOURCE_HOME = 'https://coinpaprika.com/';
const coinPage = (id: string) => `https://coinpaprika.com/coin/${encodeURIComponent(id)}/`;

/** How long one coin's answer is served again before the source is read anew; the source's free tier is rate-limited. */
export const COIN_FACTS_KEEP_MS = 10 * 60_000;
/** The most coins kept at once: the call is public, so any ticker can be asked for. The oldest goes first. */
export const COIN_FACTS_KEPT = 500;
/** How long one read of the source may take. */
export const COIN_FACTS_READ_MS = 5_000;
/** The longest description sent: the source's first paragraph, cut at a sentence end. */
export const COIN_FACTS_DESCRIPTION_CHARS = 600;

export interface CoinFactsDeps {
  readonly fetch: typeof fetch;
  readonly now: () => Date;
}

export interface CoinFactsReader {
  facts(asset: string): Promise<CoinFacts>;
}

/**
 * JSON with every number kept as the text the source sent, so a supply or a cap is never rounded through a float
 * (AGENTS.md floor 2).
 */
const keepSource = (_key: string, value: unknown, context?: { source?: string }): unknown =>
  typeof value === 'number' ? (context?.source ?? null) : value;
const parseExact = (text: string): unknown => JSON.parse(text, keepSource);

/** A source number as a plain unsigned decimal (`1.2e3` is `1200`), at most 18 places; null for none, zero or a negative. */
export function plainDecimal(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const m = /^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(raw.trim());
  if (!m) return null;
  const whole = m[1] ?? '0';
  const frac = m[2] ?? '';
  const shift = Number(m[3] ?? '0');
  if (!Number.isSafeInteger(shift) || Math.abs(shift) > 60) return null;
  let digits = `${whole}${frac}`;
  let point = whole.length + shift;
  if (point < 0) {
    digits = `${'0'.repeat(-point)}${digits}`;
    point = 0;
  }
  if (point > digits.length) digits = `${digits}${'0'.repeat(point - digits.length)}`;
  const intPart = digits.slice(0, point).replace(/^0+(?=\d)/, '') || '0';
  const fracPart = digits.slice(point, point + 18).replace(/0+$/, '');
  const out = fracPart ? `${intPart}.${fracPart}` : intPart;
  return /^0(\.0*)?$/.test(out) ? null : out;
}

const record = (value: unknown): Record<string, unknown> | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : null;
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const isoOrNull = (value: unknown): string | null => {
  const s = text(value);
  if (s === null) return null;
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

/** The source's description as a short plain text: its first paragraph, no markup, cut at a sentence end. */
export function shortDescription(raw: unknown): string | null {
  const s = text(raw);
  if (s === null) return null;
  const first = (s.split(/\n\s*\n|\r\n\s*\r\n/)[0] ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (first === '') return null;
  if (first.length <= COIN_FACTS_DESCRIPTION_CHARS) return first;
  const cut = first.slice(0, COIN_FACTS_DESCRIPTION_CHARS);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > 0 ? cut.slice(0, end + 1) : `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : cut.length)}…`;
}

/**
 * The source's coin for a ticker: an active coin whose symbol is the ticker, the best ranked of them when several share
 * it (a ticker is not unique across coins). Null when the source has none ranked.
 */
export function pickCoin(search: unknown, asset: string): { id: string } | null {
  const list = record(search)?.currencies;
  if (!Array.isArray(list)) throw new CoinFactsError('the source answered a search with no list of coins');
  const want = asset.toUpperCase();
  let best: { id: string; rank: number } | null = null;
  for (const one of list) {
    const c = record(one);
    const id = text(c?.id);
    const symbol = text(c?.symbol);
    const rank = Number(typeof c?.rank === 'string' ? c.rank : NaN);
    if (!c || !id || symbol?.toUpperCase() !== want || c.is_active !== true || !Number.isSafeInteger(rank) || rank <= 0) continue;
    if (best === null || rank < best.rank) best = { id, rank };
  }
  return best && { id: best.id };
}

export function createCoinFacts(deps: CoinFactsDeps): CoinFactsReader {
  const kept = new Map<string, { at: number; facts: CoinFacts }>();
  const inFlight = new Map<string, Promise<CoinFacts>>();

  const get = async (path: string, notFoundIsNull = false): Promise<unknown> => {
    let res: Response;
    try {
      res = await deps.fetch(`${COINPAPRIKA_API_BASE}${path}`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(COIN_FACTS_READ_MS),
      });
    } catch (err) {
      throw new CoinFactsError(`the source was not reached: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (notFoundIsNull && res.status === 404) return null;
    if (!res.ok) throw new CoinFactsError(`the source answered ${res.status}`);
    try {
      return parseExact(await res.text());
    } catch {
      throw new CoinFactsError('the source answered with something that is not JSON');
    }
  };

  const read = async (asset: string): Promise<CoinFacts> => {
    const readAt = deps.now().toISOString();
    const coin = pickCoin(await get(`/search?q=${encodeURIComponent(asset)}&c=currencies&modifier=symbol_search&limit=250`), asset);
    if (coin === null) return { status: 'unknown', asset, source: { name: SOURCE_NAME, url: SOURCE_HOME, readAt } };
    const id = encodeURIComponent(coin.id);
    const [ticker, about] = await Promise.all([get(`/tickers/${id}`), get(`/coins/${id}`, true)]);
    const t = record(ticker);
    if (!t) throw new CoinFactsError('the source answered a ticker that is not an object');
    const usd = record(record(t.quotes)?.USD);
    return {
      status: 'known',
      asset,
      name: text(t.name) ?? text(record(about)?.name) ?? asset,
      description: shortDescription(record(about)?.description),
      marketCapUsd: plainDecimal(usd?.market_cap),
      circulatingSupply: plainDecimal(t.circulating_supply),
      totalSupply: plainDecimal(t.total_supply),
      // The source sends 0 for a coin with no cap on its supply.
      maxSupply: plainDecimal(t.max_supply),
      updatedAt: isoOrNull(t.last_updated),
      source: { name: SOURCE_NAME, url: coinPage(coin.id), readAt },
    };
  };

  return {
    async facts(asset) {
      const key = asset.toUpperCase();
      const now = deps.now().getTime();
      const hit = kept.get(key);
      if (hit && now - hit.at < COIN_FACTS_KEEP_MS) return hit.facts;
      const running = inFlight.get(key);
      if (running) return running;
      const next = read(asset)
        .then((facts) => {
          kept.delete(key);
          kept.set(key, { at: deps.now().getTime(), facts });
          while (kept.size > COIN_FACTS_KEPT) {
            const oldest = kept.keys().next().value;
            if (oldest === undefined) break;
            kept.delete(oldest);
          }
          return facts;
        })
        .finally(() => inFlight.delete(key));
      inFlight.set(key, next);
      return next;
    },
  };
}
