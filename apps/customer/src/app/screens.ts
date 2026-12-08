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

/** The desk's chart library starts with the desk's own code, not after its first read answers (project-state#4597). */
const withChart =
  <T>(load: () => Promise<T>) =>
  () => {
    void import('../features/trade/vendor/lightweight-charts.standalone.production.js');
    return load();
  };
const loaders: Record<ScreenId, Loader> = {
  home: () => import('../features/home/screen'),
  money: () => import('../features/money/screen'),
  coin: () => import('../features/coin/screen'),
  'trade/markets': () => import('../screens/trade/markets'),
  'trade/desk': withChart(() => import('../screens/trade/desk')),
  'trade/buy': () => import('../screens/trade/buy'),
  'trade/convert': () => import('../screens/trade/convert'),
  'trade/options': () => import('../screens/trade/options'),
  'trade/execution': () => import('../screens/trade/execution'),
  'trade/terminal': () => import('../screens/trade/terminal'),
  'trade/otc': () => import('../screens/trade/otc'),
  'trade/futures': withChart(() => import('../screens/trade/futures')),
  'trade/margin': () => import('../screens/trade/margin'),
  charts: () => import('../screens/charts'),
  pay: () => import('../features/pay/screen'),
  more: () => import('../features/more/screen'),
  notifications: () => import('../screens/notifications'),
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
