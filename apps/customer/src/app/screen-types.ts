/** Redesigned screens (UI-SPEC 3.2 and 7.2). Each id maps to one folder: `apps/customer/src/features/<id>/screen/`, or `apps/customer/src/screens/<id>/` while it waits (tooling/shape/feature-folders.mjs). */
export type ScreenId =
  | 'home'
  | 'money'
  | 'coin'
  | 'trade/markets'
  | 'trade/desk'
  | 'trade/buy'
  | 'trade/convert'
  | 'trade/options'
  | 'trade/execution'
  | 'trade/terminal'
  | 'trade/otc'
  | 'trade/futures'
  | 'trade/perps'
  | 'trade/margin'
  | 'charts'
  | 'pay'
  | 'more'
  | 'notifications'
  | 'account';

/** What the shell hands to a screen: the matched route's path, its query string and its `:param` values. */
export interface ScreenProps {
  path: string;
  /** Includes the leading `?`, or is empty. */
  search: string;
  params: Record<string, string>;
}
