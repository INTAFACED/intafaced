import type http from 'node:http';
import type { MarketReader } from '@intafaced/market-reader';
import { TapeAskError, type TapeAsk, type TapeCandles } from './tape/candles.js';

/**
 * The real market's past, for a service of ours on this machine that keeps it on its own disk (the strategy lab). It only reads, it knows no
 * account, and what it asks waits behind everything a person looks at (`later` in packages/market-reader/src/info.ts).
 *
 *   GET /past/coins                                    { coins: [name, ...], widestStops: { name: percent } }  what is listed now
 *   GET /past/market?coin=BTC                          { coin, network, nowMs, sizeDecimals, bid, ask }
 *   GET /past/candles?coin=BTC&interval=1h&from=&to=   { rows: [[openMs, open, high, low, close, volume], ...] }  opened in [from, to)
 *                    ...&now=1                       the same, for a strategy that trades and has to decide on the newest candle at once
 *   GET /past/seconds?coin=BTC&seconds=5&from=&to=     { candles, gaps } of 1, 5, 15 or 30 seconds, from the trades that were written down
 *                    ...&prices=1                    the same, and in each candle how much was bought and sold at each price (tape/candles.ts)
 *   GET /past/funding?coin=BTC&from=&to=               { rates: [[timeMs, rate], ...], next }                      `next`: where to go on
 */
export const PAST = '/past/';

export interface PastMarket {
  readonly sizeDecimals: number;
  /** Null: nobody can say now. */
  readonly bid: string | null;
  readonly ask: string | null;
}

export interface PastDoorOptions {
  readonly reader: Pick<MarketReader, 'pastCandles' | 'pastFunding'>;
  readonly coins: () => readonly string[];
  /** Where a trade has only its own money behind it: the widest stop, in percent, that is met before the exchange closes it by force. */
  readonly widestStops: () => Readonly<Record<string, string>>;
  readonly market: (coin: string) => Promise<PastMarket>;
  /** Null: no trade is written down here. */
  readonly seconds: (ask: TapeAsk) => Promise<TapeCandles | null>;
  /** False: the prices of a test stack are made up, and everybody who gets them hears it. */
  readonly isReal: boolean;
  readonly clock: () => number;
}

/** So many reads may wait here at once. Whoever comes then is told to come again. Those who have to decide now have places of their own. */
const MOST = { past: 6, now: 20 };
const HERE = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const CAME_FROM_OUTSIDE = ['x-forwarded-for', 'x-forwarded-host', 'forwarded', 'cf-connecting-ip', 'origin'];
/** Asked by a program on this machine, for nobody outside it. */
export const isFromHere = (req: http.IncomingMessage): boolean =>
  HERE.has(req.socket.remoteAddress ?? '') && CAME_FROM_OUTSIDE.every((name) => req.headers[name] === undefined);

const isNow = (url: URL): boolean => url.searchParams.get('now') === '1';

class Bad extends Error {}

const wholeMs = (value: string | null, name: string): number => {
  const ms = value !== null && /^\d{1,15}$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(ms)) throw new Bad(`${name} has to be a time in whole milliseconds`);
  return ms;
};

/** Answers what begins with `PAST` and says so. Everything else is left alone. */
export function pastDoor({
  reader,
  coins,
  widestStops,
  market,
  seconds,
  isReal,
  clock,
}: PastDoorOptions): (req: http.IncomingMessage, res: http.ServerResponse) => boolean {
  const inside = { now: 0, past: 0 };

  const answer = async (url: URL, signal: AbortSignal): Promise<object | null> => {
    if (url.pathname === `${PAST}coins`) return { coins: coins(), widestStops: widestStops() };
    const coin = url.searchParams.get('coin') ?? '';
    if (!coins().includes(coin)) return null;
    if (url.pathname === `${PAST}market`) return { coin, network: isReal ? 'mainnet' : 'pretend', nowMs: clock(), ...(await market(coin)) };
    const startMs = wholeMs(url.searchParams.get('from'), 'from');
    const endMs = wholeMs(url.searchParams.get('to'), 'to') - 1;
    if (endMs < startMs) throw new Bad('from has to be before to');
    if (url.pathname === `${PAST}candles`) {
      const interval = url.searchParams.get('interval') ?? '';
      const rows = await reader.pastCandles({
        coin,
        interval,
        startMs,
        endMs,
        signal,
        turn: isNow(url) ? 'first' : 'follow',
      });
      return { rows: rows.map((r) => [r.openMs, r.open, r.high, r.low, r.close, r.volume]) };
    }
    if (url.pathname === `${PAST}seconds`) {
      const bar = Number(url.searchParams.get('seconds'));
      return seconds({ coin, seconds: bar, fromMs: startMs, toMs: endMs + 1, byPrice: url.searchParams.get('prices') === '1' });
    }
    if (url.pathname !== `${PAST}funding`) return null;
    const { rows, isFull } = await reader.pastFunding({ coin, startMs, endMs, signal });
    const last = rows.at(-1)?.timeMs;
    return { rates: rows.map((r) => [r.timeMs, r.rate]), next: isFull && last !== undefined && last < endMs ? last + 1 : null };
  };

  const statusOf = (error: unknown): number => {
    if (error instanceof Bad || error instanceof TapeAskError) return 400;
    const code = error instanceof Error && 'code' in error ? error.code : null;
    return code === 'refused' ? 400 : 503;
  };

  return (req, res) => {
    const url = new URL(req.url ?? '/', 'http://here');
    if (!url.pathname.startsWith(PAST)) return false;
    const say = (status: number, body: object): void => {
      if (res.destroyed) return;
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(body));
    };
    const place = isNow(url) ? 'now' : 'past';
    if (!isFromHere(req)) say(403, { error: 'only for this machine' });
    else if (req.method !== 'GET') say(405, { error: 'GET only' });
    else if (inside[place] >= MOST[place]) say(503, { error: 'busy' });
    else {
      inside[place] += 1;
      // Whoever went away needs no answer, so nothing more is asked at the exchange for them.
      const gone = new AbortController();
      res.once('close', () => gone.abort());
      answer(url, gone.signal)
        .then((body) => (body === null ? say(404, { error: 'not found' }) : say(200, body)))
        .catch((error: unknown) => say(statusOf(error), { error: error instanceof Error ? error.message : String(error) }))
        .finally(() => (inside[place] -= 1));
    }
    return true;
  };
}
