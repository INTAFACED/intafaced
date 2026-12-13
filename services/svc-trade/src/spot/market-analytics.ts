import type { FastifyInstance } from 'fastify';
import { formatAmount, type Amount } from '@intafaced/ledger-client';
import { badRequest, badSymbol } from '../ccxt-errors.js';
import { publicRead } from '../route-inventory.js';
import type { Market, PublicTapePrint } from './types.js';

const ANALYTICS_WINDOWS = { '5m': 5 * 60_000, '1h': 60 * 60_000, '24h': 24 * 60 * 60_000 } as const;
export type AnalyticsWindow = keyof typeof ANALYTICS_WINDOWS;
const TRADE_ANALYTICS_WINDOW_UNSET = 'trade.analytics_window_unset';
const TRADE_ANALYTICS_WINDOW_INVALID = 'trade.analytics_window_invalid';
export const ANALYTICS_MAX_PRINTS = 500;

export interface MarketAnalytics {
  readonly symbol: string;
  readonly window: AnalyticsWindow;
  readonly windowMs: number;
  readonly from: string;
  readonly to: string;
  readonly trades: number;
  readonly buyTrades: number;
  readonly sellTrades: number;
  readonly buyVolume: string;
  readonly sellVolume: string;
  readonly aggressorDifferential: string;
  readonly quoteVolume: string;
  readonly high: string | null;
  readonly low: string | null;
  readonly last: string | null;
  readonly complete: boolean;
  readonly coveredFrom: string | null;
}

export function parseAnalyticsWindow(raw: unknown): { ok: true; window: AnalyticsWindow } | { ok: false; code: string; message: string } {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (text === '') return { ok: false, code: TRADE_ANALYTICS_WINDOW_UNSET, message: 'analytics window is unset: name one of 5m, 1h, 24h' };
  if (!Object.hasOwn(ANALYTICS_WINDOWS, text)) {
    return { ok: false, code: TRADE_ANALYTICS_WINDOW_INVALID, message: `analytics window ${text} is not one of 5m, 1h, 24h` };
  }
  return { ok: true, window: text as AnalyticsWindow };
}

export function computeAnalytics(
  symbol: string,
  window: AnalyticsWindow,
  prints: readonly PublicTapePrint[],
  nowMs: number,
  complete: boolean,
): MarketAnalytics {
  const windowMs = ANALYTICS_WINDOWS[window];
  const fromMs = nowMs - windowMs;
  const inside = prints.filter((p) => p.ts.getTime() >= fromMs && p.ts.getTime() <= nowMs);
  let buy: Amount = 0n;
  let sell: Amount = 0n;
  let quote: Amount = 0n;
  let buyTrades = 0;
  let high: Amount | null = null;
  let low: Amount | null = null;
  let last: PublicTapePrint | null = null;
  let earliest: number | null = null;
  for (const p of inside) {
    if (p.side === 'buy') {
      buy += p.qty;
      buyTrades += 1;
    } else sell += p.qty;
    quote += p.quoteAmount;
    if (high === null || p.price > high) high = p.price;
    if (low === null || p.price < low) low = p.price;
    if (last === null || p.ts.getTime() > last.ts.getTime() || (p.ts.getTime() === last.ts.getTime() && p.sequence > last.sequence))
      last = p;
    if (earliest === null || p.ts.getTime() < earliest) earliest = p.ts.getTime();
  }
  return {
    symbol,
    window,
    windowMs,
    from: new Date(fromMs).toISOString(),
    to: new Date(nowMs).toISOString(),
    trades: inside.length,
    buyTrades,
    sellTrades: inside.length - buyTrades,
    buyVolume: formatAmount(buy),
    sellVolume: formatAmount(sell),
    aggressorDifferential: formatAmount(buy - sell),
    quoteVolume: formatAmount(quote),
    high: high === null ? null : formatAmount(high),
    low: low === null ? null : formatAmount(low),
    last: last === null ? null : formatAmount(last.price),
    complete,
    coveredFrom: complete ? new Date(fromMs).toISOString() : earliest === null ? null : new Date(earliest).toISOString(),
  };
}

export function registerMarketAnalyticsRoute(
  app: FastifyInstance,
  deps: {
    readonly marketBySymbol: (symbol: string) => Promise<Market | null>;
    readonly publicTape: (marketId: string, limit: number, sinceMs?: number) => Promise<PublicTapePrint[]>;
    readonly now: () => Date;
  },
): void {
  app.get<{ Params: { symbol: string }; Querystring: { window?: string } }>('/api/v1/analytics/:symbol', publicRead, async (req, reply) => {
    const symbol = decodeURIComponent(req.params.symbol);
    const market = await deps.marketBySymbol(symbol);
    if (!market) {
      const refusal = badSymbol(symbol);
      return reply.code(refusal.status).send(refusal.body);
    }
    const parsed = parseAnalyticsWindow(req.query.window);
    if (!parsed.ok) {
      const refusal = badRequest(parsed.message, parsed.code);
      return reply.code(refusal.status).send(refusal.body);
    }
    const nowMs = deps.now().getTime();
    const prints = await deps.publicTape(market.id, ANALYTICS_MAX_PRINTS, nowMs - ANALYTICS_WINDOWS[parsed.window]);
    return reply.code(200).send(computeAnalytics(market.symbol, parsed.window, prints, nowMs, prints.length < ANALYTICS_MAX_PRINTS));
  });
}
