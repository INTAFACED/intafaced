// @vitest-environment happy-dom
/** The page that changes a stop that follows the price, or one of several, on both sizes. TEST figures. */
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
function page(what: 'laptop' | 'phone', covers = '1', stops = 1, apart?: readonly Pick<Guard, 'trigger' | 'covers' | 'trail'>[]) {
  const asked: Draft[] = [];
  const trade = some<Position>({
    market: 'BTC-PERP',
    side: 'long',
    size: '1',
    value: '59500',
    entry: '59000',
    mark: '59500',
    leverage: '5',
    stop: apart
      ? some<Exit>({ orderId: 'a', trigger: apart[0]!.trigger })
      : some<Exit>({ orderId: 'a', trigger: '58800', trail: TWO, ...(covers === '1' ? {} : { covers, bare: '0.5' }) }),
    target: null,
    guards: (apart ?? Array.from({ length: stops }, () => ({ trigger: '58800', covers: stops > 1 ? '0.5' : covers, trail: TWO }))).map(
      (one, i) => some<Guard>({ orderId: 'ab'[i]!, kind: 'stop', state: 'armed', rests: 'exchange', ...one }),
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
  const type = (to: string) =>
    act(() => {
      const field = box.querySelector('input')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, to);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
  /** The button at the foot. */
  const foot = (words: string) => [...box.querySelectorAll('button')].find((b) => b.textContent?.startsWith(words));
  return { asked, press, type, foot, text: () => box.textContent, done: () => act(() => root.unmount()) };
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

// Catches: a trade with stops at two prices quoted as if all of it left at the first one, so the page showed a smaller loss than they make together (#22672).
// The engine's own sum was right all along: only the form asked it about another stop.
it.each([
  ['laptop', 'fixed'],
  ['phone', 'fixed'],
  ['laptop', 'following'],
  ['phone', 'following'],
] as const)('on the %s two %s stops at prices of their own are quoted together until one price is named', (what, how) => {
  const { asked, type, foot, text, done } = page(what, '1', 2, [
    { trigger: '58800', covers: '0.6', ...(how === 'following' ? { trail: TWO } : {}) },
    { trigger: '57000', covers: '0.4', ...(how === 'following' ? { trail: { by: 'percent', away: '5' } } : {}) },
  ]);
  expect(asked.length).toBeGreaterThan(0);
  expect(asked.every((d) => d.do === 'protect' && d.stop === 'keep' && d.target === 'keep' && !d.trail)).toBe(true);
  expect(text()).toContain('$700.00');
  expect(text()).toContain('First of 2 stop losses');
  expect(text()).toContain('0.6 BTC at 58,800');
  expect(text()).toContain('0.4 BTC at 57,000');
  expect(foot('2 stop losses already set')).toBeDefined();

  // Another price is one new stop for all of it, and so is the first one once somebody names it.
  const one = (stop: string) => ({ do: 'protect', market: 'BTC-PERP', stop, target: 'keep' });
  type('58000');
  expect(asked.at(-1)).toEqual(one('58000'));
  expect(text()).toContain('$1,190.00');
  expect(foot('Review')).toBeDefined();
  type('58800');
  expect(asked.at(-1)).toEqual(one('58800'));
  expect(text()).toContain('$1,190.00');
  expect(foot('Review')).toBeDefined();
  done();

  if (how === 'fixed') return;
  const again = page(what, '1', 2, [
    { trigger: '58800', covers: '0.6', trail: TWO },
    { trigger: '57000', covers: '0.4', trail: { by: 'percent', away: '5' } },
  ]);
  again.press('Fixed price');
  expect(again.asked.at(-1)).toEqual(one('58800'));
  again.done();
});
