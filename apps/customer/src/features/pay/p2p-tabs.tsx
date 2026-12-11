import { Tabs } from '@intafaced/ui/lit/templates';
import { payCopy } from './copy';

const P2P_ROOMS = [
  { href: '/p2p', key: 'offers' },
  { href: '/uc/order', key: 'yourOrders', match: ['/p2p/orders', '/chat'] },
  { href: '/uc/ad', key: 'yourOffers', match: ['/p2p/offers'] },
  { href: '/p2p/methods', key: 'paymentMethods' },
  { href: '/p2p/access', key: 'tradingAccess' },
] as const;

/** The room a path is in: its own address, or one of the addresses it answers for. */
function roomOf(path: string): string | undefined {
  return P2P_ROOMS.find((room) => room.href === path || ('match' in room && (room.match as readonly string[]).includes(path)))?.href;
}

export function P2PTabs({ current, order = false, look = 'lit' }: { current?: string; order?: boolean; look?: 'lit' | 'app' }) {
  if (look === 'app') {
    // The APP look: the rooms as chips that scroll sideways on a phone; the room you are in is the chosen chip.
    const lit = current ?? (typeof location === 'undefined' ? undefined : roomOf(location.pathname));
    return (
      <nav
        className="app-chips app-chips--scroll"
        aria-label={payCopy.t('p2pRooms')}
        data-testid="p2p-rooms"
        data-order={order || undefined}
      >
        {P2P_ROOMS.map(({ href, key }) => (
          <a key={href} href={href} className="app-chip" aria-current={href === lit ? 'page' : undefined}>
            {payCopy.t(key)}
          </a>
        ))}
      </nav>
    );
  }
  return (
    <div data-testid="p2p-rooms" data-order={order || undefined}>
      <Tabs
        label={payCopy.t('p2pRooms')}
        current={current}
        items={P2P_ROOMS.map(({ href, key, ...rest }) => ({ href, label: payCopy.t(key), ...rest }))}
      />
    </div>
  );
}
