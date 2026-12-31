// @vitest-environment happy-dom
import { act, type JSX } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { still } from '../../base/still.ts';
import type { Account, Known, Market, Plug, Preview, Problem, Quote, Who } from '../../plug.ts';
import type { Asset, Swap } from '../../plug/markets.ts';
import type { Money, Way } from '../../plug/money.ts';
import type { Standing } from '../../plug/person.ts';
import { SwapForm as SwapOnLaptop, TradeForm as TradeOnLaptop } from '../glass/stage-forms.tsx';
import { SwapForm, TradeForm } from '../phone/forms.tsx';
import { HouseIs, type House } from './kit.tsx';
import { People } from './money.tsx';

const partial = <T,>(one: Partial<T>): T => one as T,
  known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: Date.now() }),
  live = <T,>(value: T) => still(known(value));
const allow = { words: 'Allow trading', start: vi.fn(async () => undefined), allows: true as const },
  first: Problem = { field: 'account', weight: 'stops', words: 'Allow trading in this tab first.', next: allow };
const plugOf = (is: Standing['is']): Plug =>
  partial<Plug>({
    mode: 'test',
    who: live<Who>({ as: 'person', name: null, blocked: 'Allow this browser to trade for you.', next: allow }),
    person: partial<NonNullable<Plug['person']>>({ standing: live(partial<Standing>({ is })) }),
    account: live(partial<Account>({ free: '9700', equity: '9700' })),
    positions: live([]),
    orders: live([]),
    holdings: live([]),
    fills: live([]),
    markets: live([
      partial<Market>({
        id: 'ETH-PERP',
        base: 'ETH',
        quote: 'USDC',
        kind: 'perp',
        open: true,
        maxLeverage: 20,
        sizeStep: '0.001',
        priceStep: () => '0.1',
        minValue: '10',
      }),
    ]),
    quote: () => live(partial<Quote>({ mark: '1600', bid: '1599.9', ask: '1600.1', change24h: '0' })),
    book: () => live({ bids: [], asks: [] }),
    candles: () => Object.assign(live([]), { older: async () => false }),
    preview: () =>
      partial<Preview>({
        problems: [first],
        liquidation: { before: null, after: null },
        before: partial<Preview['before']>({}),
        after: partial<Preview['after']>({}),
      }),
    daily: partial<NonNullable<Plug['daily']>>({
      asset: () =>
        live(
          partial<Asset>({
            id: 'ETH',
            symbol: 'ETH',
            name: 'Ethereum',
            main: 'ETH-PERP',
            markets: ['ETH-PERP'],
            own: 'ETH-PERP',
            future: 'ETH-PERP',
          }),
        ),
      assets: live([]),
      swap: () => partial<Swap>({ problems: [first] }),
    }),
    money: partial<Money>({
      people: live([]),
      gaps: live([]),
      ways: live([partial<Way>({ id: 'w', to: 'somebody', from: 'wallet', asset: 'USDC', most: '298' })]),
    }),
  });
let root: Root;
const says = async (is: Standing['is'], what: JSX.Element): Promise<{ text: string; allows: boolean }> => {
  await act(async () => root.render(<HouseIs.Provider value={partial<House>({ plug: plugOf(is) })}>{what}</HouseIs.Provider>));
  await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
  const text = document.body.textContent ?? '';
  return { text, allows: [...document.querySelectorAll('button')].some((b) => b.textContent!.startsWith('Allow trading')) };
};
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = '<div></div>';
  root = createRoot(document.body.firstElementChild!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const trade = { k: 'trade', id: 'ETH', market: 'ETH-PERP', side: 'long', amount: '50' } as const;
// Catches: "Allow trading" on a frozen account. Our service refuses it, the button came back without a word, and nobody was told that a freeze is why.
it.each([
  ['a coin on the phone', <SwapForm key="a" id="ETH" way="buy" amount="20" at={0} />],
  ['a coin on a laptop', <SwapOnLaptop key="b" id="ETH" way="buy" amount="20" />],
  ['a trade on the phone', <TradeForm key="c" page={trade} at={0} />],
  ['a trade on a laptop', <TradeOnLaptop key="d" id="ETH" market="ETH-PERP" side="long" amount="50" />],
])('says that the account is frozen, and offers nothing that is refused then, for %s', async (_, form) => {
  const frozen = await says('frozen', form);
  expect(frozen.text).toContain('Your account is frozen, so no new order can be sent. You can open it again in your account.');
  expect(frozen.allows).toBe(false);
  const open = await says('open', form);
  expect(open.text).not.toContain('frozen');
  expect(open.allows).toBe(true);
});
// Catches: "You can send at most $298.00" while nothing leaves the wallet.
it('names no sum that can be sent while the account is frozen', async () => {
  const frozen = await says('frozen', <People />);
  expect(frozen.text).toContain('Your account is frozen, so nothing goes out.');
  expect(frozen.text).not.toContain('298');
  expect((await says('open', <People />)).text).toContain('298');
});
