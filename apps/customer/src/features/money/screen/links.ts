import { defaultDeskPair, isHiddenPath } from './deps';

export function deskHref(symbol: string | null, sell: boolean): string | null {
  const desk = `/trade/spot/${(symbol ?? defaultDeskPair).replace('/', '-')}`;
  return isHiddenPath(desk) ? null : `${desk}${sell ? '?side=sell' : ''}`;
}

/**
 * The trading account's own desk: the spot desk with no pair named, so it opens on a market the venue lists (its BTC
 * market first) and the venue account, never a default pair the venue does not list, which opens another account's desk (#15940).
 */
export function venueDeskHref(): string | null {
  return isHiddenPath('/trade/spot') ? null : '/trade/spot';
}

export function buyHref(asset: string | null, symbol: string | null, sell: boolean): string | null {
  if (isHiddenPath('/trade/buy')) return deskHref(symbol, sell);
  return `/trade/buy?${asset ? `asset=${encodeURIComponent(asset)}&` : ''}side=${sell ? 'sell' : 'buy'}`;
}
