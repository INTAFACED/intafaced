import { assertMarketOpen, assertSettlementRails, assertSpotSurface, assertTradable } from '../spot/risk.js';
import { TradeError, type Market } from '../spot/types.js';

export interface ConvertPairAsset {
  readonly asset: string;
  readonly maxPerConvert: { readonly amount: string; readonly asset: string } | null;
}

export interface ConvertPairs {
  readonly assets: ConvertPairAsset[];
  readonly restricted: string[];
  readonly paused: boolean;
}

function convertible(market: Market, at: Date): boolean {
  try {
    assertSpotSurface(market, 'convert');
    assertTradable(market);
    assertSettlementRails(market);
    assertMarketOpen(market, at);
    return true;
  } catch {
    return false;
  }
}

function limitAssetFor(asset: string, open: readonly Market[]): string {
  const pairs = open.filter((m) => m.baseAsset === asset).sort((a, b) => a.symbol.localeCompare(b.symbol));
  return pairs[0]?.quoteAsset ?? asset;
}

export function convertPairs(markets: readonly Market[], at: Date, maxOrder: number | null, paused = false): ConvertPairs {
  const open = markets.filter((m) => convertible(m, at));
  const offered = new Set(open.flatMap((m) => [m.baseAsset, m.quoteAsset]));
  const refusedOnly = new Set(markets.filter((m) => m.kind === 'spot' && !open.includes(m)).flatMap((m) => [m.baseAsset, m.quoteAsset]));
  const assets = [...offered].sort().map((asset) => ({
    asset,
    maxPerConvert: maxOrder === null ? null : { amount: String(maxOrder), asset: limitAssetFor(asset, open) },
  }));
  return { assets, restricted: [...refusedOnly].filter((a) => !offered.has(a)).sort(), paused };
}

const CASH = new Set([
  'AED',
  'AUD',
  'BRL',
  'CAD',
  'CHF',
  'CNY',
  'CZK',
  'DKK',
  'EUR',
  'GBP',
  'HKD',
  'HUF',
  'IDR',
  'ILS',
  'INR',
  'JPY',
  'KRW',
  'MXN',
  'MYR',
  'NOK',
  'NZD',
  'PHP',
  'PLN',
  'RON',
  'SAR',
  'SEK',
  'SGD',
  'THB',
  'TRY',
  'USD',
  'ZAR',
]);

export const isCashCurrency = (asset: string): boolean => CASH.has(asset);

export type ConvertRoute = { readonly kind: 'direct'; readonly symbol: string; readonly side: 'buy' | 'sell' };

export function convertRoute(markets: readonly Market[], at: Date, from: string, to: string): ConvertRoute {
  const open = markets.filter((m) => convertible(m, at));
  const buy = open.find((m) => m.baseAsset === to && m.quoteAsset === from);
  if (buy) return { kind: 'direct', symbol: buy.symbol, side: 'buy' };
  const sell = open.find((m) => m.baseAsset === from && m.quoteAsset === to);
  if (sell) return { kind: 'direct', symbol: sell.symbol, side: 'sell' };
  const offered = new Set(open.flatMap((m) => [m.baseAsset, m.quoteAsset]));
  const cashSide = CASH.has(from) ? to : CASH.has(to) ? from : null;
  if (cashSide !== null && from !== to && offered.has(cashSide)) {
    throw new TradeError(
      `${from} to ${to} needs two linked legs through a crypto leg, which are not built; nothing was quoted`,
      'trade.convert_two_leg_unbuilt',
      { from, to },
    );
  }
  throw new TradeError(`no market converts ${from} to ${to}; nothing was quoted`, 'trade.convert_pair_unlisted', { from, to });
}
