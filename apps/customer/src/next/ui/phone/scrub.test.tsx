// @vitest-environment happy-dom
/** What stands under the total on the phone. TEST figures. */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Account, Change, Dec, Plug } from '../../plug.ts';
import { HouseIs, type House } from '../columns/kit.tsx';
import { useHead, type Times } from '../columns/times.tsx';
import { Line, type Moment } from '../sheet/moment.ts';
import { Scrub, TotalAlone } from './scrub.tsx';

vi.mock('./add.tsx', () => ({ AddMoney: () => null }));
vi.mock('./lens.tsx', () => ({ Lens: () => null }));
const partial = <T,>(fields: Partial<T>) => fields as T;
const live = <T,>(value: T) => still<T>({ is: 'known', value, at: 0 });
const made = (coins: Dec): Change => ({
  from: '10000',
  to: '9997.44',
  deposits: '0',
  withdrawals: '0',
  trading: '0',
  coins,
  funding: '0',
  fees: '0',
});

/** What Home says on the phone, and beside it what the laptop's head says of the same moment. */
function home({
  day,
  longer,
  at = { is: 'now' },
  since,
  began = null,
  here,
}: {
  day: Dec;
  longer: Dec;
  at?: Moment;
  since?: number;
  began?: number | null;
  /** What lies in the open wallet, where they have another one too. */ here?: Dec;
}) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const box = document.createElement('div'),
    root = createRoot(box),
    line = new Line();
  line.span = 'month';
  line.moment = at;
  const plug = partial<Plug>({
    who: live({ as: 'person', name: null, blocked: null }),
    account: live(partial<Account>({ everything: '9997.44', ...(here === undefined ? {} : { here }) })),
    holdings: live([]),
    positions: live([]),
    orders: live([]),
    quotes: live({}),
    markets: live([]),
    worth: () => live([]),
    began: live(began),
    change: (range) => live(made(range === '1D' ? day : longer)),
  });
  const times = partial<Times>({
    line,
    at,
    watch: () => () => undefined,
    whole: () => 10_000,
    word: () => 'then',
    since: () => (since === undefined ? null : { made: since, added: 12.5 }),
    engine: partial<Times['engine']>({ now: partial<Times['engine']['now']>({ all: 9997.44 }) }),
  });
  const Laptop = () => <i data-laptop="">{useHead()?.more}</i>;
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, times })}>
          <Scrub />
          <Laptop />
        </HouseIs.Provider>,
      ),
    );
    return {
      figure: box.querySelector('.t-fig')!.textContent!,
      phone: box.querySelector('.t-more')!.textContent!,
      laptop: box.querySelector('[data-laptop]')!.textContent!,
    };
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
}

// Catches: "−$3 since you began" on the phone where the laptop says −$2.56, and "−$0" for a loss under half a dollar (seen on the beta, #19145).
it('counts the cents of a gain or a loss under a hundred dollars', () => {
  expect(home({ day: '-0.66', longer: '-2.56' }).phone).toMatch(/^−\$0\.66.*−\$2\.56 ?in a month$/);
  expect(home({ day: '-0.66', longer: '-0.31' }).phone).toContain('−$0.31');
  expect(home({ day: '-0.66', longer: '-250.99' }).phone).toContain('−$251');
});
// Catches: "+$1.88 in 24h" and "+$1.85 since you began" about the same few hours of a new account (main, 31 Dec 2026).
it('says once what a new account made, as long as the last 24 hours are all there is', () => {
  const hours = (n: number) => Date.now() - n * 3_600_000;
  expect(home({ day: '1.88', longer: '1.85', began: hours(2) }).phone).toMatch(/^\+\$1\.88.*in 24h\s*$/);
  expect(home({ day: '1.88', longer: '1.85', began: hours(25) }).phone).toContain('+$1.85');
});
// Catches: the same loss rounded away while the thumb stands on a moment of the past.
it('counts them since a moment of the past as well, on both screens', () => {
  const at = { is: 'then', t: Date.now() - 86_400_000 } as const;
  expect(home({ day: '0', longer: '0', at, since: -2.56 })).toMatchObject({
    phone: '−$2.56since then, and $12.50 added',
    laptop: '−$2.56 since then',
  });
  expect(home({ day: '0', longer: '0', at, since: 250.99 }).laptop).toBe('+$251 since then');
});
// Catches: −$588 over the line beside −$602.00 for the same stop loss in the list under it, and nothing said that the line leaves out the fee (#22978).
it('says that what a move of every price makes is before fees', () => {
  expect(home({ day: '0', longer: '0', at: { is: 'if', move: -0.1 } }).phone).toMatch(/before fees$/);
});
// Catches: the change of one wallet put onto the sum of all of them, so that what the other wallet trades stood there as unmoved (review of #23057).
it('with several wallets, shows what the open one makes and never a sum of all of them', () => {
  const at = { is: 'if', move: -0.1 } as const;
  expect(home({ day: '0', longer: '0', at, here: '5000' })).toMatchObject({ figure: '$0.00', phone: 'before fees · open wallet only' });
  expect(home({ day: '0', longer: '0', at, here: '9997.44' }).figure).toBe('$9,997');
});

// Catches: on the phone a new account went from $10,000 to $11,001 beside "$0.00 in 24h", and nothing there said that money had come (#23523).
it('says what came where somebody new has no line yet', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const now = { at: Date.now() - 60_000, what: 'deposit', words: 'USDC received', fee: '0', state: 'done', where: 'wallet' };
  const plug = partial<Plug>({
    who: live({ as: 'person', name: null, blocked: null }),
    account: live(partial<Account>({ everything: '11001.53' })),
    holdings: live([]),
    positions: live([]),
    orders: live([]),
    quotes: live({}),
    markets: live([]),
    worth: () => live([]),
    change: () => live(made('0')),
    money: {
      places: live([]),
      moves: live([]),
      gaps: live([]),
      activity: () =>
        live({
          lines: [
            { ...now, id: 'usdc', amount: '1000', effect: '1000' },
            { ...now, id: 'eth', amount: null, effect: '1.53' },
          ],
        }),
    } as never,
  });
  const box = document.createElement('div'),
    root = createRoot(box),
    times = partial<Times>({ line: new Line(), at: { is: 'now' }, watch: () => () => undefined, whole: () => null, since: () => null });
  try {
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<House>({ plug, times })}>
          <TotalAlone />
        </HouseIs.Provider>,
      ),
    );
    expect(box.querySelector('.t-more')!.textContent).toContain('+$1,001.53 added to your wallet');
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
