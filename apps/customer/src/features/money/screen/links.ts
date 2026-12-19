import { defaultDeskPair, isHiddenPath } from './deps';

function deskHref(symbol: string | null, sell: boolean): string | null {
  const desk = `/trade/spot/${(symbol ?? defaultDeskPair).replace('/', '-')}`;
  return isHiddenPath(desk) ? null : `${desk}${sell ? '?side=sell' : ''}`;
}

export function venueDeskHref(): string | null {
  return isHiddenPath('/trade/spot') ? null : '/trade/spot';
}

export function buyHref(asset: string | null, symbol: string | null, sell: boolean): string | null {
  if (isHiddenPath('/trade/buy')) return deskHref(symbol, sell);
  return `/trade/buy?${asset ? `asset=${encodeURIComponent(asset)}&` : ''}side=${sell ? 'sell' : 'buy'}`;
}
