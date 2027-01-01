// @vitest-environment happy-dom
/** The page that changes a stop that follows the price, or several stops, on both sizes. TEST figures. */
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
function page(what: 'laptop' | 'phone', covers = '1', stops = 1, other: Partial<Position> = {}) {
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
    ...other,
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
  const field = () => box.querySelector<HTMLInputElement>('input[inputmode="decimal"]')!;
  const type = (words: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), words);
      field().dispatchEvent(new Event('input', { bubbles: true }));
    });
  const button = (words: string) => [...box.querySelectorAll('button')].find((b) => b.textContent?.trim().replace(/Enter$/, '') === words);
  return { asked, press, type, button, field, text: () => box.textContent, done: () => act(() => root.unmount()) };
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

// Catches: the loss of one stop for all of it at the nearest price, smaller than what the two that stand would lose, over "Stop loss already set here" (#22672).
const THREE = { by: 'percent', away: '3' } as const;
it.each([
  ['laptop', false],
  ['phone', false],
  ['laptop', true],
  ['phone', true],
] as const)('on the %s stops at two prices are quoted together until one for all of it is set (following: %s)', (what, follow) => {
  const guard = (trigger: string, covers: string, trail: Guard['trail']) =>
    some<Guard>({ orderId: trigger, kind: 'stop', trigger, covers, state: 'armed', rests: 'exchange', ...(follow ? { trail } : {}) });
  const { asked, press, type, button, field, text, done } = page(what, '1', 2, {
    stop: some<Exit>({ orderId: '58800', trigger: '58800' }),
    guards: [guard('57000', '0.4', THREE), guard('58800', '0.6', TWO)],
  });
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.every((d) => d.do === 'protect' && d.stop === 'keep' && d.target === 'keep')).toBe(true);
  expect(text()).toContain('$700.00');
  expect(text()).not.toMatch(/already set here|already is|1,190/);
  expect(field().value).toBe('');
  const rows = [
    `Stop loss at 58,800${follow ? ', follows by 2%' : ''}0.6 BTC`,
    `Stop loss at 57,000${follow ? ', follows by 3%' : ''}0.4 BTC`,
  ];
  expect(text()).toContain(rows[0]);
  expect(text()!.indexOf(rows[1]!)).toBeGreaterThan(text()!.indexOf(rows[0]!));
  expect(button('Stop loss at 2 prices')).toBeDefined();

  // The first price again is a change: one stop for all of it takes the place of both.
  type('58800');
  expect(asked.at(-1)).toEqual({ do: 'protect', market: 'BTC-PERP', stop: '58800', target: 'keep' });
  expect(text()).toContain('$1,190.00');
  expect(text()).toContain('Until now 57,000');
  expect(button('Review')).toBeDefined();
  type('');
  expect(text()).toContain('$700.00');
  // Two that follow by different distances are no stop "At a price", and choosing that sets one.
  expect(button('At a price')!.getAttribute(what === 'phone' ? 'aria-pressed' : 'aria-selected')).toBe(String(!follow));
  press('At a price');
  expect(field().value.replace(',', '')).toBe(follow ? '58800' : '');
  done();
});
