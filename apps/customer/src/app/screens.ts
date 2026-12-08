import type { ComponentType } from 'react';
import { lazyRoom } from '../shared/lazy-room';
import type { ScreenId, ScreenProps } from './screen-types';

export type ScreenComponent = ComponentType<ScreenProps>;

/**
 * Registry of redesigned screens (UI-SPEC 7.2, B2). Every id is a folder, `src/features/<id>/screen/` (the ids
 * tooling/shape/feature-folders.mjs lists as WAITING: `src/screens/<id>/`), whose `index.tsx` default-exports a component taking `ScreenProps`. Until a screen's builder
 * replaces its file, the stub there renders the old view inside `.legacy-room`, so every route
 * keeps working through the migration. Each stub file belongs to that screen's builder.
 */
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
  charts: () => import('../features/charts/screen'),
  pay: () => import('../features/pay/screen'),
  more: () => import('../features/more/screen'),
  notifications: () => import('../features/notifications/screen'),
  account: () => import('../features/account/screen'),
};

export const screens = Object.fromEntries(Object.entries(loaders).map(([id, load]) => [id, lazyRoom(load)])) as Record<
  ScreenId,
  ScreenComponent
>;

/**
 * Starts downloading a screen's code before it can render (a signed-in room waits for the boot refresh first), so
 * the two happen side by side. `lazy` reuses the same module when the screen renders.
 */
export function preloadScreen(id: ScreenId): void {
  void loaders[id]().catch(() => undefined);
}
