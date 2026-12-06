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
 * The rooms of an old area that already draw wholly on the desk's kit (lit parts, `--lit-*` roles): they render straight
 * into the shell, outside `.legacy-room`, so none of its element styles reaches them. Today: connecting an outside
 * assistant (/agents/connect) and building a new agent (/agents/new), whose own element defaults are in
 * features/more/agent-flow-room.css (#13984).
 */
const onDeskKit = (area: LegacyArea, path: string) => area === 'more' && /^\/agents\/(?:connect|new)(?:[?#]|$)/.test(path);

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
  const room = <Suspense fallback={<RoomLoading label={t('Opening room')} />}>{view}</Suspense>;
  if (onDeskKit(area, path)) return room;
  return <div className={area === 'pay' ? 'if-business' : 'legacy-room'}>{room}</div>;
}
