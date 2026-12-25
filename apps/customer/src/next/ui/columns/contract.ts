/** What a chart shows, right behind its sign. A perpetual is named, because its price and a trade in it aren't those of the coin itself: "BTC perpetual". */
import type { Market } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';

const GROUP: Record<string, string> = {
  crypto: 'coin',
  stock: 'share',
  index: 'index',
  metal: 'metal',
  commodity: 'raw material',
  currency: 'currency',
};
/** `place`: "on Paragon", only where the same name stands in more than one. */
export function contractOf({ group }: Pick<Asset, 'group'>, kind: Market['kind'] | undefined, place = ''): string {
  const at = place ? ` ${place}` : '',
    of = GROUP[group] ? `, ${GROUP[group]}` : '';
  if (!kind) return at;
  return kind === 'perp' ? ` perpetual${at}${group === 'crypto' ? '' : of}` : `${at}${of}`;
}
