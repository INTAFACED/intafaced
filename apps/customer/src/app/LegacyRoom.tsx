import { Suspense } from 'react';
import { useAppProduct } from '@intafaced/ui/product';
import { lazyRoom } from '../shared/lazy-room';
import { RoomLoading } from './RoomLoading';
import { appCopy } from './app-copy';
import { findRoom } from './navigation';

const TradeRoutes = lazyRoom(() => import('../features/trade/TradeRoutes').then((module) => ({ default: module.TradeRoutes })));
const PayRoutes = lazyRoom(() => import('../features/pay/PayRoutes').then((module) => ({ default: module.PayRoutes })));
const MoneyRoutes = lazyRoom(() => import('../features/money/MoneyRoutes').then((module) => ({ default: module.MoneyRoutes })));
export const preloadAccountRoutes = () => import('../features/account/AccountRoutes').then((module) => ({ default: module.AccountRoutes }));
const AccountRoutes = lazyRoom(preloadAccountRoutes);
const MoreRoutes = lazyRoom(() => import('../features/more/MoreRoutes').then((module) => ({ default: module.MoreRoutes })));

const isAlgoRoom = (path: string) => /^\/quant(?:[/?#]|$)/.test(path);

export type LegacyArea = 'money' | 'trade' | 'pay' | 'more' | 'person';

export function isBankRoom(path: string): boolean {
  const pathname = path.split(/[?#]/)[0] ?? path;
  if (pathname !== '/bank' && !pathname.startsWith('/bank/')) return false;
  return !/^\/bank\/(?:business|ramps)(?:\/|$)/.test(pathname);
}

function isPayRoom(path: string): boolean {
  const pathname = path.split(/[?#]/)[0] ?? path;
  return pathname.startsWith('/pay/');
}

const MONEY_DESK_PATHS: ReadonlySet<string> = new Set([
  '/bank/ramps',
  '/bank/ramps/accounts',
  '/bank/ramps/cash-out',
  '/uc/recharge',
  '/uc/withdraw',
  '/uc/withdraw/address',
  '/uc/withdraw/allowlist',
  '/uc/withdraw/approvals',
]);

const OWN_FRAME_ON_DESKTOP = new Set(['/support', '/support/new', '/support/tickets', '/agents/new']);

function roomFrame(area: LegacyArea, path: string, desktop: boolean): string | null {
  const route = (path.split('?')[0] ?? path).replace(/(.)\/$/, '$1');
  if (MONEY_DESK_PATHS.has(route)) return 'money-room';
  if (isAlgoRoom(path)) return 'desk-room algo-room';
  const room = findRoom(route);
  if (room && ['/agents', '/agents/:agentId', '/p2p', '/support/tickets/:ticketId'].includes(room.path)) return null;
  if (desktop && OWN_FRAME_ON_DESKTOP.has(route)) return null;
  if (room?.kit) return 'desk-room';
  if (area === 'money' && isBankRoom(path)) return 'bank-room';
  if (area === 'pay') return isPayRoom(path) ? 'pay-room' : 'if-business';
  return 'desk-room';
}

export function LegacyRoom({ area, path }: { area: LegacyArea; path: string }) {
  const { t } = appCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  const view =
    area === 'money' ? (
      <MoneyRoutes path={path} />
    ) : area === 'trade' ? (
      <TradeRoutes path={path} />
    ) : area === 'pay' ? (
      <PayRoutes path={path} />
    ) : area === 'more' ? (
      <MoreRoutes path={path} />
    ) : (
      <AccountRoutes path={path} />
    );
  const frame = roomFrame(area, path, desktop);
  const content = <Suspense fallback={<RoomLoading label={t('Opening room')} />}>{view}</Suspense>;
  return frame ? <div className={frame}>{content}</div> : content;
}
