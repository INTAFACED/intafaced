import type { ComponentType } from 'react';
import { lazyRoom } from '../shared/lazy-room';
import { withChartEngine } from './desk-loader';
import type { ScreenId, ScreenProps } from './screen-types';

export type ScreenComponent = ComponentType<ScreenProps>;

type Loader = () => Promise<{ default: ComponentType<ScreenProps> }>;

const loaders: Record<ScreenId, Loader> = {
  home: () => import('../features/home/screen'),
  money: () => import('../features/money/screen'),
  coin: () => import('../features/coin/screen'),
  'trade/markets': () => import('../features/trade/screen/markets'),
  'trade/desk': () => import('../features/trade/screen/desk'),
  'trade/buy': () => import('../features/trade/screen/buy'),
  'trade/convert': () => import('../features/trade/screen/convert'),
  'trade/options': () => import('../features/trade/screen/options'),
  'trade/execution': () => import('../features/trade/screen/execution'),
  'trade/terminal': () => import('../features/trade/screen/terminal'),
  'trade/otc': () => import('../features/trade/screen/otc'),
  'trade/futures': () => import('../features/trade/screen/futures'),
  'trade/margin': () => import('../features/trade/screen/margin'),
  'trade/records': () => import('../features/trade/screen/records'),
  charts: () => import('../features/charts/screen'),
  pay: () => import('../features/pay/screen'),
  more: () => import('../features/more/screen'),
  notifications: () => import('../features/notifications/screen'),
  account: () => import('../features/account/screen'),
};

const OPENS_ON_A_CHART: ReadonlySet<string> = new Set<ScreenId>(['trade/desk', 'trade/futures']);

export const screens = Object.fromEntries(
  Object.entries(loaders).map(([id, load]) => [id, lazyRoom(OPENS_ON_A_CHART.has(id) ? () => withChartEngine(load) : load)]),
) as Record<ScreenId, ScreenComponent>;

export function preloadScreen(id: ScreenId): void {
  void loaders[id]().catch(() => undefined);
}
