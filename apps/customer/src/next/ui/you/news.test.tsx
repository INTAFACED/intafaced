// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Inbox, Message } from '../../plug/markets.ts';
import type { Market, Plug } from '../../plug.ts';
import { HouseIs } from '../columns/kit.tsx';
import { News } from './news.tsx';

const partial = <T,>(one: Partial<T>): T => one as T;
const at = Date.parse('2026-12-24T08:00:00Z');
const note = (id: string, about: Message['about']): Message => ({
  id,
  at,
  about,
  title: `Notice ${id}`,
  words: 'It happened.',
  market: null,
  weight: 'calm',
  read: false,
});
let root: Root, look: (id: string, inSight: boolean) => void;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  document.body.innerHTML = '<div></div>';
  root = createRoot(document.body.firstElementChild!);
  const rows = new Map<string, Element>();
  let tell: IntersectionObserverCallback = () => undefined;
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(f: IntersectionObserverCallback) {
        tell = f;
      }
      observe(row: Element) {
        rows.set(row.getAttribute('data-new')!, row);
      }
      disconnect() {
        rows.clear();
      }
    },
  );
  look = (id, isIntersecting) =>
    tell([partial<IntersectionObserverEntry>({ target: rows.get(id)!, isIntersecting })], partial<IntersectionObserver>({}));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Catches: a margin warning that counts as read although it was filtered out, or stood further down than anybody looked.
it('marks as read only what stood in sight for two seconds', async () => {
  const mark = vi.fn(async () => ({ done: true as const })),
    list = [note('seen', 'order'), note('passed', 'order'), note('below', 'money')],
    now = { is: 'known' as const, value: partial<Inbox>({ list, unread: 7 }), at: 0 },
    inbox = {
      ...partial<NonNullable<Plug['daily']>['inbox']>({ mark, older: async () => false }),
      read: () => now,
      watch: () => () => undefined,
    };
  const house = partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({
    plug: partial<Plug>({ daily: partial<NonNullable<Plug['daily']>>({ inbox }) }),
  });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        <News open={() => undefined} />
      </HouseIs.Provider>,
    ),
  );
  look('seen', true);
  look('passed', true);
  await act(async () => vi.advanceTimersByTimeAsync(1_000));
  look('passed', false);
  await act(async () => vi.advanceTimersByTimeAsync(5_000));
  expect(mark.mock.calls).toEqual([[['seen']]]);
  const all = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Mark all 7 read')!;
  await act(async () => all.click());
  expect(mark).toHaveBeenLastCalledWith('all');
});

// Catches: an order whose twenty-nine fills nobody can look at, and one that says of each of them what is open now.
it('shows how an order filled behind one press', async () => {
  const fills = [
      { id: 'f1', at, size: '0.5', price: '3.021', left: '2.1' },
      { id: 'f2', at, size: '2.1', price: '3.02', left: '0' },
    ],
    list = [
      { ...note('order', 'order'), fills },
      { ...note('one', 'order'), fills: fills.slice(0, 1) },
    ],
    inbox = {
      ...partial<NonNullable<Plug['daily']>['inbox']>({ mark: async () => ({ done: true as const }), older: async () => false }),
      read: () => now,
      watch: () => () => undefined,
    },
    now = { is: 'known' as const, value: partial<Inbox>({ list, unread: 2 }), at: 0 };
  const house = partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({
    plug: partial<Plug>({ daily: partial<NonNullable<Plug['daily']>>({ inbox }) }),
  });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        <News open={() => undefined} />
      </HouseIs.Provider>,
    ),
  );
  const [press, ...more] = [...document.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')];
  expect([press!.textContent, more.length]).toEqual(['Show the 2 fills', 0]);
  await act(async () => press!.click());
  expect([...document.querySelectorAll('li :is(span, small)')].map((one) => one.textContent)).toEqual([
    '0.5 at 3.021',
    '2.1 left after this fill',
    '2.1 at 3.02',
    'Nothing left after this fill',
  ]);
});

// Catches: "your answer is ready" that can't be pressed, or that opens another answer than its own.
it('leads from an answer about a trader to that very answer', async () => {
  const leave = vi.fn(),
    open = vi.fn(),
    list = [{ ...note('ready', 'news'), look: 'l2' }, note('other', 'news')],
    now = { is: 'known' as const, value: partial<Inbox>({ list, unread: 2 }), at: 0 },
    inbox = {
      ...partial<NonNullable<Plug['daily']>['inbox']>({ mark: async () => ({ done: true as const }), older: async () => false }),
      read: () => now,
      watch: () => () => undefined,
    },
    house = partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({
      leave,
      plug: partial<Plug>({ daily: partial<NonNullable<Plug['daily']>>({ inbox }), follow: partial<NonNullable<Plug['follow']>>({}) }),
    });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        <News open={open} />
      </HouseIs.Provider>,
    ),
  );
  const rows = [...document.querySelectorAll<HTMLButtonElement>('button.y-one')];
  expect(rows.map((one) => one.querySelector('b')?.textContent)).toEqual(['Notice ready']);
  await act(async () => rows[0]!.click());
  expect([leave.mock.calls, open.mock.calls]).toEqual([[[{ room: 'follow', part: 'l2' }]], []]);
});

// Catches: "$50.00 waits for your yes" that can't be pressed, or that opens the list of payments, while five minutes run.
it('leads from a payment that waits for their yes to their cards', async () => {
  const leave = vi.fn(),
    open = vi.fn(),
    list = [{ ...note('asks', 'money'), place: 'card' }],
    now = { is: 'known' as const, value: partial<Inbox>({ list, unread: 1 }), at: 0 },
    inbox = {
      ...partial<NonNullable<Plug['daily']>['inbox']>({ mark: async () => ({ done: true as const }), older: async () => false }),
      read: () => now,
      watch: () => () => undefined,
    },
    house = partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({
      leave,
      plug: partial<Plug>({ daily: partial<NonNullable<Plug['daily']>>({ inbox }) }),
    });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        <News open={open} />
      </HouseIs.Provider>,
    ),
  );
  await act(async () => document.querySelector<HTMLButtonElement>('button.y-one')!.click());
  expect([leave.mock.calls, open.mock.calls]).toEqual([[[{ room: 'more', part: 'card' }]], []]);
});

// Catches: "your idea has stopped trading" that opens the page of its coin, where nothing says why it stopped.
it('leads from a message about an idea at work to that idea, and not to its coin', async () => {
  const leave = vi.fn(),
    open = vi.fn(),
    list = [{ ...note('ended', 'order'), market: 'BTC-PERP', idea: 'r1' }],
    now = { is: 'known' as const, value: partial<Inbox>({ list, unread: 1 }), at: 0 },
    inbox = {
      ...partial<NonNullable<Plug['daily']>['inbox']>({ mark: async () => ({ done: true as const }), older: async () => false }),
      read: () => now,
      watch: () => () => undefined,
    },
    markets = { is: 'known' as const, value: [partial<Market>({ id: 'BTC-PERP', base: 'BTC' })], at: 0 },
    none = { is: 'loading' as const },
    house = partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({
      leave,
      plug: partial<Plug>({
        daily: partial<NonNullable<Plug['daily']>>({ inbox, asset: () => ({ read: () => none, watch: () => () => undefined }) }),
        markets: { read: () => markets, watch: () => () => undefined },
        alone: partial<NonNullable<Plug['alone']>>({}),
      }),
    });
  await act(async () =>
    root.render(
      <HouseIs.Provider value={house}>
        <News open={open} />
      </HouseIs.Provider>,
    ),
  );
  await act(async () => document.querySelector<HTMLButtonElement>('button.y-one')!.click());
  expect([leave.mock.calls, open.mock.calls]).toEqual([[[{ room: 'lab', part: 'r1' }]], []]);
});
