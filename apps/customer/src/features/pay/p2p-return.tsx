import { currentReturnLocation, navigate } from '../../app/location';
import { safeReturnTo } from '../../app/navigation';
import { P2P_BOARD_SORTS } from '@intafaced/contracts/p2p-procedures';
import { id } from './schemas';

type P2PReturn = { href: string; kind: 'offer' | 'order' | 'offers' | 'orders' };
export function p2pReturn(candidate: string | null): P2PReturn {
  const fallback: P2PReturn = { href: '/p2p', kind: 'offers' };
  const safe = safeReturnTo(candidate);
  const url = new URL(safe, 'https://intafaced.invalid');
  const offer = url.pathname === '/p2p';
  if (!offer && url.pathname !== '/uc/order') return fallback;
  const params = new URLSearchParams();
  const reference = offer ? 'offerId' : 'tradeId';
  for (const [key, value] of url.searchParams) {
    if (url.searchParams.getAll(key).length !== 1) continue;
    const valid =
      (key === reference && id.safeParse(value).success) ||
      (offer && key === 'asset' && /^[A-Z0-9._-]{1,16}$/.test(value)) ||
      (offer && key === 'fiatCurrency' && /^[A-Z]{3}$/.test(value)) ||
      (offer && key === 'side' && ['buy', 'sell'].includes(value)) ||
      (offer && key === 'limit' && ['50', '200'].includes(value)) ||
      (offer && key === 'makerId' && id.safeParse(value).success) ||
      (offer && key === 'methodId' && /^[A-Za-z0-9._-]{1,64}$/.test(value)) ||
      (offer && key === 'fiatAmount' && /^\d{1,18}(\.\d{1,18})?$/.test(value)) ||
      (offer && key === 'sort' && (P2P_BOARD_SORTS as readonly string[]).includes(value));
    if (valid) params.append(key, value);
  }
  const hash = /^#[A-Za-z0-9._:-]{1,128}$/.test(url.hash) ? url.hash : '';
  return {
    href: url.pathname + (params.size ? '?' + params.toString() : '') + hash,
    kind: params.has(reference) ? (offer ? 'offer' : 'order') : offer ? 'offers' : 'orders',
  };
}
let marketArrival: { owner: string | null; href: string } | undefined;
export function closeReturnedOffer(owner: string | null) {
  const url = new URL(location.href);
  url.searchParams.delete('offerId');
  const href = url.pathname + url.search + url.hash;
  marketArrival = { owner, href };
  navigate(href, true);
}
export function consumeMarketArrival(owner: string | null) {
  const matches = marketArrival?.owner === owner && marketArrival.href === currentReturnLocation();
  marketArrival = undefined;
  return matches;
}
