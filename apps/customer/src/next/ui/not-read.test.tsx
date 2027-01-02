// @vitest-environment happy-dom
/** What couldn't be read is never told as nothing (#19506). TEST figures. */
import './desk/no-owner-stacks.testkit.ts';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, test } from 'vitest';
import { still } from '../base/known.ts';
import type { Account, Change, Danger, Known, Live, Market, Owned, Plug, Position, Preview, Quote } from '../plug.ts';
import type { Asset, Away, MarketsPart } from '../plug/markets.ts';
import type { Activity as Told, Drawn, Gap, Money } from '../plug/money.ts';
import type { Wait } from '../plug/waits.ts';
import { HouseIs, type House } from './columns/kit.tsx';
import { Activity } from './columns/lists.tsx';
import { Answer } from './desk/Answer.tsx';
import { Engine, Shell } from './desk/core.tsx';
import { WaitRow } from './desk/waits/row.tsx';
import { asked, useAskedTime } from './glass/asked.tsx';
import { useKept } from './columns/kept.ts';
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

// Catches: "No SOL left in trading." to somebody whose SOL lies in a trading account that didn't answer.
it.each([
  ['computer', <GlassExit id="SOL" market="SOL-USDC" what="stop" />],
  ['phone', <PhoneExit id="SOL" market="SOL-USDC" what="stop" at={0} />],
])('the form for a coin’s stop loss on a %s says that trading couldn’t be read, and not that the coin is gone', (_, form) => {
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
  expect(says([TRADING])).toContain('is unknown right now. Your trading account couldn’t be read.');
  expect(says([TRADING])).not.toContain('You have no SOL');
  expect(says([])).toContain('No SOL left in trading.');
  // a wallet that is silent takes nothing from what trading said
  expect(says([WALLET])).toContain('No SOL left in trading.');
});

/** A feed that can fall silent while something stands there. */
function feed<T>(value: T) {
  let now: Known<T> = { is: 'known', value, at: 0 };
  const heard = new Set<() => void>();
  const put = (is: 'known' | 'old'): void => {
    now = { is, value, at: 0 };
    for (const tell of heard) tell();
  };
  return { put, live: { read: () => now, watch: (f) => (heard.add(f), () => void heard.delete(f)) } satisfies Live<T> };
}
// Catches: an answer that is right when it is asked and stays there with its loss, or its "every position has a stop loss", after the connection is gone,
// because nothing it stands on was listened to.
test('an answer about risk that stays open is taken back at once, on Home and on the desk', () => {
  const fix = { do: 'protect', market: 'BTC-PERP', stop: '45000', target: 'keep' } as const,
    positions = feed<readonly Position[]>([
      partial<Position>({
        market: 'BTC-PERP',
        side: 'long',
        leverage: '5',
        size: '1',
        value: '50000',
        profit: '0',
        room: '0.12',
        liquidation: '44000',
        guardsRead: 'known',
      }),
    ]),
    dangers = feed<readonly Danger[]>([
      {
        kind: 'no stop',
        market: 'BTC-PERP',
        words: 'BTC has no stop.',
        title: 'BTC has no stop',
        cost: '2090.92',
        when: 'if it falls 50%',
        fix,
      },
    ]),
    orders = feed<readonly never[]>([]),
    plug = partial<Plug>({
      positions: positions.live,
      dangers: dangers.live,
      orders: orders.live,
      holds: live([]),
      holdings: live([]),
      markets: live([]),
      account: live(partial<Account>({ equity: '10000' })),
      events: live([]),
      rest: partial<NonNullable<Plug['rest']>>({
        // told.ts itself has its own tests: here it only has to be asked again
        told: () => ({
          title: positions.live.read().is === 'known' ? 'Every position has a stop loss' : 'Your current risk can’t be confirmed',
          lines: [{ words: 'BTC long', text: '' }],
          go: null,
          topic: null,
          about: { kind: 'something else', id: null },
        }),
      }),
    });
  function Home({ text }: { text: string }) {
    const heard = useAskedTime(plug, text);
    return <p>{useKept([text, heard], () => JSON.stringify(asked(plug, text, false)))}</p>;
  }
  const box = document.createElement('div'),
    root = createRoot(box);
  const cases: readonly [ReactNode, RegExp][] = [
    [<Home key="a" text="what can hurt me" />, /2,090\.92/],
    [<Home key="b" text="how far am i from liquidation" />, /12(\.0)?%/],
    [<Home key="d" text="what is my leverage" />, /5×/],
    [
      <Engine.Provider key="c" value={plug}>
        <Answer text="are my positions protected" clear={() => {}} />
      </Engine.Provider>,
      /Every position has/,
    ],
  ];
  for (const [what, fresh] of cases) {
    act(() => root.render(what));
    expect(box.textContent).toMatch(fresh);
    act(() => [positions, dangers, orders].forEach((one) => one.put('old')));
    expect(box.textContent).toContain('risk can’t be confirmed');
    expect(box.textContent).not.toMatch(fresh);
    act(() => [positions, dangers, orders].forEach((one) => one.put('known')));
    expect(box.textContent).toMatch(fresh);
  }
  act(() => root.unmount());
});

// Catches: "$600.50 can leave" or an open loss that stays on Home as if it were of now, because the answer that stands there listens to neither.
test('what may leave and what a trade loses are told again the moment they go old, and once they are back', () => {
  const positions = feed<readonly Position[]>([
      partial<Position>({ market: 'BTC-PERP', side: 'long', leverage: '5', size: '1', value: '5000', profit: '-210', guardsRead: 'known' }),
    ]),
    account = feed(partial<Account>({ equity: '10000', withdrawable: '600.5' })),
    may = feed('600.5'),
    places = feed<never[]>([]),
    plug = partial<Plug>({
      positions: positions.live,
      dangers: live([]),
      orders: live([]),
      holds: live([]),
      holdings: live([]),
      markets: live([]),
      events: live([]),
      account: account.live,
      money: partial<Money>({ mayLeave: may.live, places: places.live, gaps: live([]) }),
      rest: partial<NonNullable<Plug['rest']>>({
        // told.ts itself has its own tests: here it only has to be asked again
        told: (words) =>
          /withdraw/.test(words)
            ? {
                title: [account, may, places].every((one) => one.live.read().is === 'known')
                  ? '$600.50 can leave now'
                  : 'can’t be confirmed',
                lines: [{ words: 'Trading', amount: '1' }],
                go: null,
                topic: null,
                about: { kind: 'something else', id: null },
              }
            : null,
      }),
    });
  function Home({ text }: { text: string }) {
    const heard = useAskedTime(plug, text);
    return <p>{useKept([text, heard], () => JSON.stringify(asked(plug, text, false)))}</p>;
  }
  const box = document.createElement('div'),
    root = createRoot(box);
  const desk = (
    <Engine.Provider key="desk" value={plug}>
      <Answer text="why can’t I withdraw" clear={() => {}} />
    </Engine.Provider>
  );
  for (const [what, by, fresh] of [
    [<Home key="a" text="why can’t i withdraw" />, [account, may, places], /can leave now/],
    [desk, [account, may, places], /can leave now/],
    [<Home key="b" text="which trades lose money" />, [positions], null],
  ] as const) {
    act(() => root.render(what));
    const first = box.textContent;
    if (fresh) expect(first).toMatch(fresh);
    expect(first).not.toContain('can’t be confirmed');
    for (const one of by) {
      act(() => one.put('old'));
      expect(box.textContent).toContain('can’t be confirmed');
      if (fresh) expect(box.textContent).not.toMatch(fresh);
      act(() => one.put('known'));
      expect(box.textContent).toBe(first);
    }
  }
  act(() => root.unmount());
});

// Catches: "I can’t answer that yet" on the phone to "what happened while I was away", where only the account couldn't be read (#22496).
it.each([null, Date.now() - 3 * 3_600_000])(
  'the time away is told as unreadable, never as a question nobody answers, and again once it is read',
  (since) => {
    const sum: { now: Known<Change> } = { now: { is: 'loading' } },
      heard = new Set<() => void>(),
      change: Live<Change> = { read: () => sum.now, watch: (run) => (heard.add(run), () => heard.delete(run)) },
      plug = partial<Plug>({
        change: () => change,
        changeSince: () => change,
        account: still({ is: 'unknown', why: 'unread' }),
        positions: live([]),
        holdings: live([]),
        markets: live([]),
        events: live([]),
        daily: partial<NonNullable<Plug['daily']>>({
          away: live(since === null ? null : partial<Away>({ since })),
          assets: live([]),
          find: () => [],
        }),
      }),
      put = (now: Known<Change>) =>
        act(() => {
          sum.now = now;
          for (const run of heard) run();
        });
    function Phone() {
      const text = 'what happened while I was away',
        time = useAskedTime(plug, text);
      return <p>{useKept([time], () => JSON.stringify(asked(plug, text, false)))}</p>;
    }
    const box = document.createElement('div'),
      root = createRoot(box);
    act(() => root.render(<Phone />));
    expect(box.textContent).toContain('Reading your account…');
    put({ is: 'unknown', why: 'Your fills can’t be read right now.' });
    expect(box.textContent).toContain('I can’t tell right now');
    expect(box.textContent).toContain('Your fills can’t be read right now.');
    expect(box.textContent).not.toContain('answer that yet');
    const none = { deposits: '0', withdrawals: '0', coins: '0', funding: '0', fees: '0', by: [] };
    put({ is: 'known', value: { from: '100', to: '87.6', trading: '-12.4', ...none }, at: 0 });
    expect(box.textContent).toContain('You are down $12.40');
    act(() => root.unmount());
  },
);

// Catches: "Nothing has happened yet." right above "Loading one more list."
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
  expect(waits).toContain('Loading one more list.');
  const behind = says(['Your wallet transfers on Base Sepolia since 04:23 are still loading']);
  expect(behind).not.toContain(nothing);
  expect(behind).toContain('Your wallet transfers on Base Sepolia since 04:23 are still loading.');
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
