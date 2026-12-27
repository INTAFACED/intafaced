// @vitest-environment happy-dom
/** What couldn't be read is never told as nothing (#19506). TEST figures. */
import './desk/no-owner-stacks.testkit.ts';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, test } from 'vitest';
import { still } from '../base/known.ts';
import type { Market, Owned, Plug, Position, Preview, Quote } from '../plug.ts';
import type { Asset, MarketsPart } from '../plug/markets.ts';
import type { Activity as Told, Drawn, Gap, Money } from '../plug/money.ts';
import type { Wait } from '../plug/waits.ts';
import { HouseIs, type House } from './columns/kit.tsx';
import { Activity } from './columns/lists.tsx';
import { Engine, Shell } from './desk/core.tsx';
import { WaitRow } from './desk/waits/index.tsx';
import { List } from './glass/activity-list.tsx';
import { NOTHING, RoomIs, type Room } from './glass/activity-look.ts';
import { ExitForm as GlassExit } from './glass/stage-forms.tsx';
import { ExitForm as PhoneExit } from './phone/forms.tsx';
import { ActivityRoom } from './phone/room-activity.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T) => still<T>({ is: 'known', value, at: 0 });
function drawn(what: ReactNode): string {
  const box = document.createElement('div'),
    root = createRoot(box);
  act(() => root.render(what));
  const text = box.textContent;
  act(() => root.unmount());
  return text;
}
const inHouse = (plug: Plug, what: ReactNode): string =>
  drawn(<HouseIs.Provider value={partial<House>({ plug })}>{what}</HouseIs.Provider>);

const gap = (id: string, where: Gap['where'], words: string): Gap => ({ id, where, words, asset: null, amount: null, since: 0 });
const TRADING = gap('trading', 'trading', 'Your trading account couldn’t be read'),
  WALLET = gap('wallet-8453', 'wallet', 'Your wallet on Base couldn’t be read');

// Catches: "You have no SOL in trading any more." to somebody whose SOL lies in a trading account that didn't answer.
it.each([
  ['computer', <GlassExit id="SOL" market="SOL-USDC" what="stop" />],
  ['phone', <PhoneExit id="SOL" market="SOL-USDC" what="stop" at={0} />],
])('the form for a coin’s auto-sell on a %s says that trading couldn’t be read, and not that the coin is gone', (_, form) => {
  const asset = live(partial<Asset>({ id: 'SOL', symbol: 'SOL', name: 'Solana', main: 'SOL-USDC', markets: ['SOL-USDC'] })),
    quote = live(partial<Quote>({ mark: '100' })),
    says = (gaps: readonly Gap[]) =>
      inHouse(
        partial<Plug>({
          account: still({ is: 'unknown', why: 'unread' }),
          positions: live<readonly Position[]>([]),
          orders: live([]),
          holdings: live([]),
          owned: live<readonly Owned[]>([]),
          dangers: live([]),
          markets: live([partial<Market>({ id: 'SOL-USDC', base: 'SOL', quote: 'USDC', kind: 'spot', priceStep: () => '0.01' })]),
          quote: () => quote,
          daily: partial<MarketsPart>({ asset: () => asset }),
          money: partial<Money>({ gaps: live(gaps) }),
        }),
        form,
      );
  expect(says([TRADING])).toContain('isn’t known now. Your trading account couldn’t be read.');
  expect(says([TRADING])).not.toContain('You have no SOL');
  expect(says([])).toContain('You have no SOL in trading any more.');
  // a wallet that is silent takes nothing from what trading said
  expect(says([WALLET])).toContain('You have no SOL in trading any more.');
});

// Catches: "Nothing has happened yet." right above "Still reading one more list."
it.each([
  ['column', <Activity />, 'Nothing has happened yet'],
  ['phone', <ActivityRoom />, 'Nothing yet'],
  [
    'computer',
    <RoomIs.Provider
      value={partial<Room>({ look: NOTHING, put: () => {}, lamp: { read: () => null, watch: () => () => {}, light: () => {} } })}
    >
      <List days={new Map()} trades={[]} />
    </RoomIs.Provider>,
    'Nothing has happened yet',
  ],
])('Activity in the %s says that nothing happened only once every list was read', (_, page, nothing) => {
  const says = (coming?: readonly string[]) => {
    const all = {
      ...live(partial<Told>({ lines: [], sums: null, gaps: [], more: false, ...(coming ? { coming } : {}) })),
      older: () => Promise.resolve(false),
    };
    return inHouse(
      partial<Plug>({
        markets: live([]),
        money: partial<Money>({ activity: () => all }),
        seen: partial<NonNullable<Plug['seen']>>({ activity: still<Drawn>({ is: 'loading' }) }),
      }),
      page,
    );
  };
  const waits = says(['Funding couldn’t be read']);
  expect(waits).not.toContain(nothing);
  expect(waits).not.toContain('0 lines');
  expect(waits).toContain('Still reading one more list.');
  expect(says()).toContain(nothing);
});

// Catches: "No" under "Reduce only" beside a plan that closes half of a trade, while that trade can't be read.
test('a plan that closes says whether it only closes once its trade is read', () => {
  const shell = partial<Parameters<typeof Shell.Provider>[0]['value']>({ market: 'BTC-PERP' }),
    plug = partial<Plug>({ markets: live([]) });
  const says = (draft: Wait['draft'], does: Partial<Preview> | null) => {
    const wait = partial<Wait>({
      id: 'w',
      market: 'BTC-PERP',
      when: { is: 'touch', way: 'down', price: '44000' },
      draft,
      does: does && partial<Preview>(does),
      words: 'BTC falls to 44,000',
      act: 'close half of BTC',
      state: 'waiting',
      mode: 'ask',
      at: 0,
      closes: null,
    });
    const box = document.createElement('tbody'),
      root = createRoot(box);
    act(() =>
      root.render(
        <Engine.Provider value={plug}>
          <Shell.Provider value={shell}>
            <WaitRow wait={wait} />
          </Shell.Provider>
        </Engine.Provider>,
      ),
    );
    const text = box.querySelectorAll('td')[6]!.textContent;
    act(() => root.unmount());
    return text;
  };
  const close = { do: 'close', market: 'BTC-PERP', share: '0.5', kind: 'market' } as const,
    open = {
      do: 'open',
      market: 'BTC-PERP',
      side: 'long',
      size: { in: 'base', amount: '1' },
      kind: 'market',
      stop: 'none',
      target: 'none',
    } as const;
  expect(says(close, null)).toBe('–');
  // the engine answers without an effect where it couldn't read the trade
  expect(says(close, { problems: [], size: null })).toBe('–');
  expect(says(close, { effect: 'shrinks', size: '0.5' })).toBe('Yes');
  expect(says(open, { effect: 'opens', size: '1' })).toBe('No');
  expect(says(null, null)).toBe('–');
});
