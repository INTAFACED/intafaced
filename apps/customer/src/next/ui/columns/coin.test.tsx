// @vitest-environment happy-dom
/** Each figure under "You own" says which place it is of. TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { still } from '../../base/known.ts';
import type { Holding, Plug, Quote } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import { Yours } from './coin.tsx';
import { HouseIs, type House } from './kit.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const partial = <T,>(some: Partial<T>): T => some as T;
const asset = partial<Asset>({ id: 'ETH', symbol: 'ETH', name: 'Ether', main: 'ETH-USDC', markets: ['ETH-USDC'] });
const held = (where: Holding['where'], day: string): Holding =>
  partial<Holding>({ asset: 'ETH', where, amount: '0.01', value: '30', price: '3000', change24h: '0.01', day });

function facts(holdings: readonly Holding[]): (string | null | undefined)[] {
  const known = <T,>(value: T) => still<T>({ is: 'known', value, at: 0 }),
    quote = known(partial<Quote>({}));
  const plug = partial<Plug>({
    holdings: known(holdings),
    positions: known([]),
    orders: known([]),
    trades: known([]),
    markets: known([]),
    quote: () => quote,
  });
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<House>({ plug })}>
        <Yours a={asset} rows={0} />
      </HouseIs.Provider>,
    ),
  );
  const names = [...box.querySelectorAll('.fact .name')].map((x) => x.textContent);
  act(() => root.unmount());
  return names;
}

it('names the place of what each made in 24 hours, where the coin lies in more than one', () => {
  expect(facts([held('trading', '0.08'), held('wallet', '0.02')])).toEqual([
    'Made you in 24h in trading',
    'Made you in 24h in your wallet',
  ]);
  expect(facts([held('trading', '0.08')])).toEqual(['Made you in 24h']);
});
