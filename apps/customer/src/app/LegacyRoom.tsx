import { Suspense } from 'react';
import { lazyRoom } from '../shared/lazy-room';
import { RoomLoading } from './RoomLoading';
import { appCopy } from './app-copy';

const TradeRoutes = lazyRoom(() => import('../features/trade/TradeRoutes').then((module) => ({ default: module.TradeRoutes })));
const PayRoutes = lazyRoom(() => import('../features/pay/PayRoutes').then((module) => ({ default: module.PayRoutes })));
const MoneyRoutes = lazyRoom(() => import('../features/money/MoneyRoutes').then((module) => ({ default: module.MoneyRoutes })));
export const preloadAccountRoutes = () => import('../features/account/AccountRoutes').then((module) => ({ default: module.AccountRoutes }));
const AccountRoutes = lazyRoom(preloadAccountRoutes);
const MoreRoutes = lazyRoom(() => import('../features/more/MoreRoutes').then((module) => ({ default: module.MoreRoutes })));

export type LegacyArea = 'money' | 'trade' | 'pay' | 'more' | 'person';

/**
 * The personal banking rooms: `/bank` and everything under it but business banking and ramps. They draw on the kit's
 * parts and their own element defaults on its roles (`features/money/bank-room.css`), not the old element sheet.
 */
export function isBankRoom(path: string): boolean {
  const pathname = path.split(/[?#]/)[0] ?? path;
  if (pathname !== '/bank' && !pathname.startsWith('/bank/')) return false;
  return !/^\/bank\/(?:business|ramps)(?:\/|$)/.test(pathname);
}

/**
 * Rooms in the other areas that draw only with the desk's kit parts (a kit template, kit tables and controls), so they
 * sit outside the old element sheet too. Every `person` room does (the account and rewards rooms), and every Support
 * room (`/support` and under it), whose own element defaults are in features/more/support-room.css.
 */
const DESK_PATHS: ReadonlySet<string> = new Set(['/uc/assets', '/uc/innovation/myorders']);
const isSupport = (path: string) => path === '/support' || path.startsWith('/support/');

/**
 * Renders an old view inside the new shell. Its element selectors (`button`, `a`, `h1`, `table`, …)
 * are scoped to `.legacy-room` in `shared/styles.css`, so they cannot reach new screens.
 * `path` is the OLD route path plus query (for example `/exchange/BTC-USDT`), because the old views read it.
 */
export function LegacyRoom({ area, path }: { area: LegacyArea; path: string }) {
  const { t } = appCopy.useCopy();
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
  const bare = path.split('?')[0] ?? path;
  const desk = area === 'person' || DESK_PATHS.has(bare) || (area === 'more' && isSupport(bare));
  return (
    <div
      className={desk ? 'desk-room' : area === 'money' && isBankRoom(path) ? 'bank-room' : area === 'pay' ? 'if-business' : 'legacy-room'}
    >
      <Suspense fallback={<RoomLoading label={t('Opening room')} />}>{view}</Suspense>
    </div>
  );
}
