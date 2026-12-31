// @vitest-environment happy-dom
import { expect, test } from 'vitest';
import { cell } from '../../live/cell.ts';
import type { Plug } from '../../plug.ts';
import type { Asset, MarketsPart } from '../../plug/markets.ts';
import { choose } from './tiles.tsx';

const known = <T>(value: T) => cell<T>({ is: 'known', value, at: 1 });
const partial = <T>(value: Partial<T>): T => value as T;
const home = (markets: string[]) =>
  partial<Plug>({
    watchlist: { ...known(markets), set: async () => ({ done: true as const }) },
    daily: partial<MarketsPart>({
      board: known({ rows: {}, groups: [] }),
      asset: (market) => {
        const id = market.replace(/-PERP$/, '');
        return known(partial<Asset>({ symbol: id, id, main: market }));
      },
    }),
  });
test('the first Home keeps followed markets after Skip and a new visit, even before price history arrives', () => {
  const follows = ['BTC-PERP', 'ETH-PERP', 'SOL-PERP', 'HYPE-PERP'];
  const first = () => choose(home(follows), 9, new Set(), true);
  expect(
    first()
      .filter((t) => t.why.is === 'follows')
      .map((t) => t.id),
  ).toEqual(['BTC', 'ETH', 'SOL', 'HYPE']);
  const other = choose(home(['ETH-PERP']), 9, new Set(), true);
  expect(other.map((t) => t.id)).not.toContain('HYPE');
  expect(first().find((t) => t.id === 'HYPE')?.why.is).toBe('follows');
});
test('reserve space for discovery, exclude holdings and show each followed market only once', () => {
  const list = choose(home(['BTC-PERP', 'ETH-PERP', 'ETH-PERP', 'SOL-PERP', 'HYPE-PERP', 'ZEC-PERP']), 6, new Set(['BTC']), true);
  expect(list.filter((t) => t.why.is === 'follows').map((t) => t.id)).toEqual(['ETH', 'SOL', 'HYPE']);
  expect(list).toHaveLength(6);
});
