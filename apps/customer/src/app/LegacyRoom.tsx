import { Suspense } from 'react';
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

/**
 * The Algo dev rooms: outside the old element sheet like the rooms below, and also `.algo-room`, which scopes the
 * rooms' own baseline (features/quant/algo.css, on the kit's `--lit-*` roles) so it never reaches another desk room.
 */
const isAlgoRoom = (path: string) => /^\/quant(?:[/?#]|$)/.test(path);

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
 * The merchant portal: every room under `/pay/` that reaches LegacyRoom (the personal Pay rooms are screens of their own).
 * Its sheets (`features/pay/pay.css` and `features/pay/portal/`) take every colour, type, font and radius from the kit's
 * `--lit-*` roles, scoped to `.pay-room`. Person-to-person still renders in the older `.if-business`.
 */
function isPayRoom(path: string): boolean {
  const pathname = path.split(/[?#]/)[0] ?? path;
  return pathname.startsWith('/pay/');
}

/**
 * Money in and out (ramps, deposit and withdraw): rooms that draw with the desk's kit parts, outside the old
 * element sheet. `.money-room` (features/money/money.css) gives their plain headings, words and tables the kit's roles.
 */
const MONEY_DESK_PATHS: ReadonlySet<string> = new Set([
  '/bank/ramps',
  '/bank/ramps/accounts',
  '/bank/ramps/cash-out',
  '/bank/ramps/new',
  '/uc/recharge',
  '/uc/withdraw',
  '/uc/withdraw/address',
  '/uc/withdraw/allowlist',
  '/uc/withdraw/approvals',
]);

/**
 * The frame a room reached through LegacyRoom renders in. None is the old wrapper (`.legacy-room`) any more (issue
 * 14327): a room that draws only with the desk's kit parts sits in `.desk-room`, a money in-and-out room in
 * `.money-room`, an Algo dev room in `.algo-room`, a personal banking room in `.bank-room`, a merchant portal room in
 * `.pay-room` and person-to-person in `.if-business`. `path` is the OLD route path plus query.
 */
export function roomFrame(area: LegacyArea, path: string): string {
  const route = (path.split('?')[0] ?? path).replace(/(.)\/$/, '$1');
  if (MONEY_DESK_PATHS.has(route)) return 'money-room';
  if (isAlgoRoom(path)) return 'desk-room algo-room';
  // A room marked `kit` (`Room.kit`) is on the desk even where its area has a frame of its own below.
  if (findRoom(route)?.kit === true) return 'desk-room';
  if (area === 'money' && isBankRoom(path)) return 'bank-room';
  if (area === 'pay') return isPayRoom(path) ? 'pay-room' : 'if-business';
  return 'desk-room';
}

/**
 * Renders an old view inside the new shell, in the frame `roomFrame` names for it.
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
  return (
    <div className={roomFrame(area, path)}>
      <Suspense fallback={<RoomLoading label={t('Opening room')} />}>{view}</Suspense>
    </div>
  );
}
