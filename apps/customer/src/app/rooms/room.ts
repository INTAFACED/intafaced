import type { NavigationCopyKey, SharedNavigationCopyKey } from '../navigation-copy';
import type { UiLocale } from '../../shared/locale';
import type { ScreenId } from '../screen-types';

export type Door = 'Home' | 'Money' | 'Trade' | 'Pay' | 'More';
export type Room = {
  path: string;
  title: NavigationCopyKey;
  description: NavigationCopyKey;
  door?: Door;
  area: Area;
  business?: boolean;
  alias?: string;
  phoneAlias?: string;
  searchable?: true;
  inPlace?: true;
  hidden?: boolean;
  screen?: ScreenId;
  kit?: true;
  ownDesktopFrame?: true;
  returnAfterSignIn?: true;
  /** Someone without an account may open it: it draws its public part, and asks for a sign-in only where money is. */
  open?: true;
  publicFrame?: true;
  gone?: string;
};

export type Area = 'public' | 'home' | 'money' | 'trade' | 'pay' | 'more' | 'person' | 'team' | 'web3';
export type RoomIn<A extends Area> = Room & { area: A };

export function areaRooms<A extends Area, const T extends Record<string, string>>(
  _area: A,
  _copy: AreaCopy<T>,
  list: readonly NoInfer<RoomIn<A> & Labelled<(keyof T & string) | SharedNavigationCopyKey>>[],
): readonly RoomIn<A>[] {
  return list;
}

export type AreaCopy<T extends Record<string, string>> = { readonly en: T } & {
  readonly [L in Exclude<UiLocale, 'en'>]?: Partial<Record<keyof T, string>>;
};
type Labelled<K> = { title: K; description: K };
export function areaCopy<const T extends Record<string, string>>(copy: AreaCopy<T>): AreaCopy<T> {
  return copy;
}
