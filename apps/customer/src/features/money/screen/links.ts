import { defaultDeskPair, isHiddenPath } from './deps';

type Mode = 'simple' | 'pro';

const deskHref = (symbol: string, sell: boolean) => `/trade/spot/${symbol}${sell ? '?side=sell' : ''}`;

export function buyHref(asset: string | null, symbol: string | null, sell: boolean, mode: Mode = 'simple'): string | null {
  if (mode === 'simple' && !isHiddenPath('/trade/buy'))
    return `/trade/buy?${asset ? `asset=${encodeURIComponent(asset)}&` : ''}side=${sell ? 'sell' : 'buy'}`;
  const target = (symbol ?? defaultDeskPair).replace('/', '-');
  return isHiddenPath(`/trade/spot/${target}`) ? null : deskHref(target, sell);
}
