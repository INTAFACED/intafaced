import { groups } from '../home-layout/groups';
import { personalRoomFor } from '../../personal/rooms/rooms';

const PERSONAL = new Set(['/pay', '/pay/send', '/pay/receive', '/pay/request', '/pay/bills', '/pay/global']);

function isPayerCheckout(): boolean {
  if (typeof location === 'undefined') return false;
  const query = new URLSearchParams(location.search);
  return query.has('token') || query.has('session');
}

export function isMerchantArea(path: string): boolean {
  if (!path.startsWith('/pay/') || PERSONAL.has(path) || personalRoomFor(path)) return false;
  return path !== '/pay/checkout' || !isPayerCheckout();
}

export function currentHref(path: string): string | undefined {
  let best: string | undefined;
  for (const group of groups)
    for (const [href, , options] of group.items) {
      const prefix = options?.match ?? href;
      if ((path === prefix || path.startsWith(`${prefix}/`)) && (best === undefined || prefix.length > best.length)) best = href;
    }
  return best;
}
