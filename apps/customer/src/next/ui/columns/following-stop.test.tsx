// @vitest-environment happy-dom
/** The page that changes a stop that follows the price, on both sizes. TEST figures. */
import '../desk/no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { still } from '../../base/known.ts';
import type { Account, Candle, Draft, Exit, Guard, Market, Plug, Position, Preview, Quote } from '../../plug.ts';
import type { Asset, MarketsPart } from '../../plug/markets.ts';
import { ExitForm as GlassExit } from '../glass/stage-forms.tsx';
import { ExitForm as PhoneExit } from '../phone/forms.tsx';
import { HouseIs, type House } from './kit.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const some = <T,>(part: Partial<T>): T => part as T;
const live = <T,>(value: T) => still<T>({ is: 'known', value, at: 0 });
const TWO = { by: 'percent', away: '2' } as const;

/** Its highest price was 60,000, so it stands at 58,800. The price is 59,500 now, and a new one would begin at 58,310. */
function page(what: 'laptop' | 'phone', covers = '1', stops = 1) {
  const asked: Draft[] = [];
  const trade = some<Position>({
    market: 'BTC-PERP',
    side: 'long',
    size: '1',
    value: '59500',
    entry: '59000',
    mark: '59500',
    leverage: '5',
    stop: some<Exit>({ orderId: 'a', trigger: '58800', trail: TWO, ...(covers === '1' ? {} : { covers, bare: '0.5' }) }),
    target: null,
    guards: Array.from({ length: stops }, (_, i) =>
      some<Guard>({
        orderId: 'ab'[i]!,
        kind: 'stop',
        trigger: '58800',
        covers: stops > 1 ? '0.5' : covers,
        state: 'armed',
        rests: 'exchange',
        trail: TWO,
      }),
    ),
    guardsRead: 'known',
  });
  const plug = some<Plug>({
    account: live(some<Account>({ equity: '10000' })),
    positions: live([trade]),
    orders: live([]),
    holdings: live([]),
    dangers: live([]),
    trails: live(true),
    markets: live([some<Market>({ id: 'BTC-PERP', base: 'BTC', quote: 'USDC', kind: 'perp', priceStep: () => '1' })]),
    quote: () => live(some<Quote>({ mark: '59500' })),
    candles: () => ({ ...live<readonly Candle[]>([]), older: async () => false }),
    preview: (draft) => {
      asked.push(draft);
      const stands = draft.do === 'protect' && draft.stop === 'keep';
      return some<Preview>({
        problems: stands ? [{ field: 'stop', words: 'That is where it already is.', weight: 'stops' }] : [],
        aheadIfStop: stands ? '-700' : '-1190',
      });
    },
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
        {what === 'phone' ? (
          <PhoneExit id="BTC" market="BTC-PERP" what="stop" at={0} />
        ) : (
          <GlassExit id="BTC" market="BTC-PERP" what="stop" />
        )}
      </HouseIs.Provider>,
    ),
  );
  const press = (words: string) => act(() => [...box.querySelectorAll('button')].find((b) => b.textContent?.trim() === words)!.click());
  return { asked, press, text: () => box.textContent, done: () => act(() => root.unmount()) };
}

// Catches: "It stands at 58,800" over the loss of a stop that would begin again at the price of now (#22040).
// Two: after an addition each part has its own, and the engine would begin a new one for all of it if it were asked for the same distance again.
it.each([
  ['laptop', 1],
  ['phone', 1],
  ['laptop', 2],
  ['phone', 2],
] as const)('on the %s %i following stops nobody has changed are quoted where they stand', (what, stops) => {
  const { asked, press, text, done } = page(what, '1', stops);
  expect(text()).toContain('58,800');
  expect(text()).toContain('$700.00');
  expect(text()).not.toMatch(/58,310|1,190/);
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.every((d) => d.do === 'protect' && d.stop === 'keep' && !d.trail)).toBe(true);

  press('3%');
  expect(asked.at(-1)).toEqual({ do: 'protect', market: 'BTC-PERP', stop: '57715', target: 'keep', trail: { by: 'percent', away: '3' } });
  expect(text()).toContain('57,715');
  expect(text()).toContain('$1,190.00');

  press('2%');
  expect(text()).toContain('$700.00');
  done();
});

// The stop that stands closes half, so what this page sends is a new one for all of it, and that one begins at the price of now.
it.each(['laptop', 'phone'] as const)('on the %s one that covers a part is quoted as the new one that is sent', (what) => {
  const { asked, text, done } = page(what, '0.5');
  expect(asked.at(-1)).toEqual({ do: 'protect', market: 'BTC-PERP', stop: '58310', target: 'keep', trail: TWO });
  expect(text()).toContain('58,310');
  done();
});
