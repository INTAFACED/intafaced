// @vitest-environment happy-dom
import '../desk/no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { endAhead, endMakes } from '../../base/held.ts';
import { still } from '../../base/known.ts';
import type { Targets } from '../../base/use-targets.ts';
import type { Account, Candle, Market, Plug, Position, Preview, Quote } from '../../plug.ts';
import type { Asset, MarketsPart } from '../../plug/markets.ts';
import { ExitForm } from '../phone/forms.tsx';
import { HouseIs, type House } from './kit.tsx';
import { TargetList } from './target-list.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const some = <T,>(part: Partial<T>): T => part as T;
const live = <T,>(value: T) => still<T>({ is: 'known', value, at: 0 });

const nothing = () => {};
const targets: Targets = {
  offered: true,
  full: false,
  left: '50',
  fields: [{ at: '120', percent: '50' }],
  draft: null,
  more: nothing,
  set: nothing,
  drop: nothing,
  clear: nothing,
  pull: nothing,
};
const read = (ahead: boolean, left = targets.left) =>
  renderToStaticMarkup(
    <TargetList
      targets={{ ...targets, left }}
      parts={[{ at: '120', size: '0.5', makes: '5', ...(ahead ? { ahead: true as const } : {}) }]}
    />,
  );

// Catches: what a target makes from the price of now, read as what it makes from the entry.
it('says from where the amount of a part is counted, also where no sum stands beside it', () => {
  expect(read(true)).toContain('+$5.00 from now');
  expect(read(false)).not.toContain('from now');
  expect(read(true)).toContain('50% has no target.');
  // Catches: "0% has no target" while one size step of the trade had none (seen on the beta's phone, 31 December).
  expect(read(true, '0.0027')).toContain('Less than 0.01% has no target.');
  expect(read(true, '0')).not.toContain('has no target');
});

// Catches: one more price field under the rows, for a target that nobody has any more (seen on the beta's phone, 31 December).
it('a phone form with several targets has their rows and no price beside them', () => {
  const guard = (orderId: string, trigger: string) =>
    ({ orderId, kind: 'target', trigger, covers: '0.5', state: 'armed', rests: 'exchange' }) as const;
  const trade = some<Position>({
    market: 'BTC-PERP',
    side: 'long',
    size: '1',
    value: '50000',
    entry: '50000',
    mark: '50000',
    leverage: '5',
    stop: null,
    target: { trigger: '55000', result: '5000' } as never,
    guards: [guard('a', '55000'), guard('b', '60000')],
    guardsRead: 'known',
  });
  const plug = some<Plug>({
    account: live(some<Account>({ equity: '10000' })),
    positions: live([trade]),
    orders: live([]),
    holdings: live([]),
    dangers: live([]),
    manyTargets: live(true),
    markets: live([some<Market>({ id: 'BTC-PERP', base: 'BTC', quote: 'USDC', kind: 'perp', priceStep: () => '1' })]),
    quote: () => live(some<Quote>({ mark: '50000' })),
    candles: () => ({ ...live<readonly Candle[]>([]), older: async () => false }),
    preview: () =>
      some<Preview>({
        problems: [{ field: 'target', words: 'That is where it already is.', weight: 'stops' }],
        targets: [
          { at: '55000', size: '0.5', makes: '2500' },
          { at: '60000', size: '0.5', makes: '5000' },
        ],
      }),
    daily: some<MarketsPart>({
      assets: live([]),
      asset: () => live(some<Asset>({ id: 'BTC', symbol: 'BTC', name: 'Bitcoin', main: 'BTC-PERP', markets: ['BTC-PERP'] })),
    }),
  });
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() =>
    root.render(
      <HouseIs.Provider value={some<House>({ plug })}>
        <ExitForm id="BTC" market="BTC-PERP" what="target" at={0} />
      </HouseIs.Provider>,
    ),
  );
  expect(box.textContent).toContain('Edit take profits');
  expect(box.textContent).toContain('Take-profit orders');
  expect(box.textContent).toContain('+$2,500.00');
  expect(box.textContent).not.toContain('That is where it already is.');
  expect([...box.querySelectorAll('input')].map((one) => one.getAttribute('aria-label'))).toEqual([
    'Take profit 1, a price',
    'Take profit 1, how much it closes',
    'Take profit 2, a price',
    'Take profit 2, how much it closes',
  ]);
  act(() => root.unmount());
});

// Catches: a dash at "At all targets", as soon as a part of the trade has none, though what each of them makes stood right above it.
it('targets for a part have a sum as well, counted from now like each of them', () => {
  const part = (makes: string | null, ahead?: true) => ({ at: '120', size: '0.3', makes, ...(ahead ? { ahead } : {}) });
  const both = some<Preview>({ aheadIfTarget: null, ifTarget: null, targets: [part('12.2', true), part('36.94', true)] });
  const trade = { coin: false, entry: '100' };
  expect([endMakes(trade, 'target', both), endAhead(trade, 'target', both)]).toEqual(['49.14', '49.14']);
  expect(endAhead(trade, 'stop', both)).toBeNull();
  expect(endAhead(trade, 'target', some<Preview>({ targets: [part('12.2', true), part(null)] }))).toBeNull();
});
