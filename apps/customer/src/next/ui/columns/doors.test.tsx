// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Live, Plug } from '../../plug.ts';
import type { Also, AlsoIdea } from '../../plug/also.ts';
import type { WalletNow } from '../../plug/from-wallet.ts';
import type { Account } from '../../plug/protected.ts';
import { useDoors } from './doors.tsx';
import { HouseIs } from './kit.tsx';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(value: T): Live<T> => {
  const now = { is: 'known', value, at: 0 } as const;
  return { read: () => now, watch: () => () => undefined };
};

// Catches: a room that nobody finds who doesn't know its name, a door to one that doesn't run, and wallet orders offered to a wallet that can't send them.
it('leads to the parts that run for them, says what each does, and puts what goes on first', () => {
  const [leave, open] = [vi.fn(), vi.fn()],
    root = createRoot(document.createElement('div')),
    show = ({
      rooms = [] as readonly string[],
      sends = true as boolean | null,
      ideas = 0,
      copies = 0,
      orders = 0,
      kept = null as number | null,
    }) => {
      const plug = partial<Plug>({
        who: live({ as: 'person', name: null, blocked: null }) as Plug['who'],
        nextDoor: live(rooms.map((name) => ({ name }))) as NonNullable<Plug['nextDoor']>,
        lab: partial<NonNullable<Plug['lab']>>({}),
        follow: partial<NonNullable<Plug['follow']>>({}),
        fromWallet: partial<NonNullable<Plug['fromWallet']>>({
          here: live(rooms.includes('onchain')),
          ...(sends === null ? {} : { sends: live(sends) }),
          now: live(partial<WalletNow>({ coins: ['USDC', 'ETH'] })),
        }),
        ...(kept === null
          ? {}
          : {
              protected: partial<NonNullable<Plug['protected']>>({
                here: live(true),
                accounts: live(Array.from({ length: kept }, () => partial<Account>({}))),
              }),
            }),
        also: live(
          partial<Also>({
            coming: false,
            ideas: Array.from({ length: ideas + copies }, (_, n) =>
              partial<AlsoIdea>({ run: partial<AlsoIdea['run']>({ state: 'running', ...(n < ideas ? {} : { what: 'copy' }) }) }),
            ),
            orders: Array.from({ length: orders }, () => partial<Also['orders'][number]>({})),
          }),
        ),
      });
      let all: ReturnType<typeof useDoors> = [];
      const Shown = () => ((all = useDoors(plug, open)), null);
      const house = partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({ plug, leave });
      act(() =>
        root.render(
          <HouseIs.Provider value={house}>
            <Shown />
          </HouseIs.Provider>,
        ),
      );
      return all;
    },
    names = (all: ReturnType<typeof useDoors>) => all.map((one) => one.name);
  expect(names(show({}))).toEqual([]);
  expect(names(show({ rooms: ['lab'] }))).toEqual(['Backtest an idea']);
  const all = show({ rooms: ['lab', 'follow', 'onchain'], kept: 0 });
  expect(names(all)).toEqual(['Backtest an idea', 'Follow a trader', 'Order from your own wallet', 'Protect your money']);
  expect(all.every((one) => !one.on && one.tells.length > 20)).toBe(true);
  all.forEach((one) => one.go());
  expect(leave.mock.calls).toEqual([[{ room: 'lab' }], [{ room: 'follow' }]]);
  expect(open.mock.calls).toEqual([[{ k: 'swap', id: 'ETH', way: 'buy', from: 'wallet' }], [{ k: 'account', act: { do: 'protect' } }]]);
  // a wallet that can only sign: nothing new is offered there, and what goes on already is still found
  expect(names(show({ rooms: ['onchain'], sends: false }))).toEqual([]);
  expect(names(show({ rooms: ['onchain'], sends: false, orders: 1 }))).toEqual(['Wallet orders']);
  expect(names(show({ rooms: ['onchain'], sends: null }))).toEqual(['Order from your own wallet']);
  expect(names(show({ rooms: ['onchain'], sends: false }))).toEqual([]);
  expect([0, 1].map((kept) => names(show({ sends: false, kept })))).toEqual([[], ['Protected money']]);
  const running = show({ rooms: ['lab', 'follow', 'onchain'], orders: 2, kept: 1 });
  expect(running.map(({ name, on }) => [name, on])).toEqual([
    ['Wallet orders', true],
    ['Protected money', true],
    ['Backtest an idea', false],
    ['Follow a trader', false],
  ]);
  expect(running[0]!.tells).toBe('2 open orders.');
  expect([1, 2].map((ideas) => show({ rooms: ['lab'], ideas })[0]!.tells)).toEqual(['1 idea is running.', '2 ideas are running.']);
  // Catches: "1 idea is running." of somebody who only copies a trader, and a lab where nothing runs behind it.
  const both = show({ rooms: ['lab', 'follow'], copies: 1 });
  expect(both.map(({ name, on, tells }) => [name, on, on ? tells : ''])).toEqual([
    ['Follow a trader', true, 'You copy 1 trader.'],
    ['Backtest an idea', false, ''],
  ]);
  act(() => root.unmount());
});

// Catches: a door that stays, or never comes, when the wallet's answer changes on a Home that is open, and a plug that begins to answer while it is drawn.
it('follows a wallet that begins or stops to send while Home is open', () => {
  let now = false;
  const heard = new Set<() => void>(),
    sends: Live<boolean> = {
      read: () => (now ? yes : no),
      watch: (tell) => (heard.add(tell), () => void heard.delete(tell)),
    },
    [yes, no] = [true, false].map((value) => ({ is: 'known', value, at: 0 }) as const) as [
      { is: 'known'; value: boolean; at: number },
      { is: 'known'; value: boolean; at: number },
    ],
    root = createRoot(document.createElement('div')),
    plugOf = (says: boolean) =>
      partial<Plug>({
        who: live({ as: 'person', name: null, blocked: null }) as Plug['who'],
        nextDoor: live([{ name: 'onchain' }]) as NonNullable<Plug['nextDoor']>,
        fromWallet: partial<NonNullable<Plug['fromWallet']>>({
          ...(says ? { sends } : {}),
          now: live(partial<WalletNow>({ coins: ['USDC', 'ETH'] })),
        }),
      }),
    open = vi.fn();
  let all: string[] = [];
  const Shown = ({ plug }: { plug: Plug }) => ((all = useDoors(plug, open).map((one) => one.name)), null),
    draw = (plug: Plug) =>
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({ plug })}>
            <Shown plug={plug} />
          </HouseIs.Provider>,
        ),
      ),
    turn = (to: boolean) => act(() => ((now = to), heard.forEach((tell) => tell())));
  const told = vi.spyOn(console, 'error');
  const plug = plugOf(true);
  draw(plug);
  expect(all).toEqual([]);
  turn(true);
  expect(all).toEqual(['Order from your own wallet']);
  turn(false);
  expect(all).toEqual([]);
  draw(plugOf(false));
  expect(all).toEqual(['Order from your own wallet']);
  draw(plug);
  expect(all).toEqual([]);
  expect(told).not.toHaveBeenCalled();
  told.mockRestore();
  act(() => root.unmount());
  expect(heard.size).toBe(0);
});

// Catches: a later room in use that Home doesn't name, one in front of a hand that is about to press, and Home without a way to all of the rest.
it('names the later rooms where something goes on, and always leads to everything', () => {
  const card = { name: 'card', title: 'Card', called: [], also: '', tells: 'Pay anywhere.', sign: 'card', under: 'pay' } as const,
    leave = vi.fn(),
    root = createRoot(document.createElement('div')),
    show = (goes: Live<readonly { room: typeof card; now: string }[]>, as: 'person' | 'visitor' = 'person') => {
      const plug = partial<Plug>({
        who: live({ as, name: null, blocked: null }) as Plug['who'],
        nextDoor: live([{ name: 'lab' }]),
        lab: partial<NonNullable<Plug['lab']>>({}),
        more: { rooms: live([card]), goes, holds: live([]), part: () => Promise.reject(new Error('Home asked for a room')) },
      });
      let all: ReturnType<typeof useDoors> = [];
      const Shown = () => ((all = useDoors(plug, vi.fn())), null);
      act(() =>
        root.render(
          <HouseIs.Provider value={partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({ plug, leave })}>
            <Shown />
          </HouseIs.Provider>,
        ),
      );
      return all;
    };
  expect(show({ read: () => ({ is: 'loading' }), watch: () => () => undefined })).toEqual([]);
  expect(show(live([])).map(({ name }) => name)).toEqual(['Backtest an idea', 'Everything you can do']);
  const all = show(live([{ room: card, now: '$42.10 left today.' }]));
  expect(all.map(({ name, tells, on }) => [name, tells, on]).slice(0, 1)).toEqual([['Card', '$42.10 left today.', true]]);
  expect(all.at(-1)!.name).toBe('Everything you can do');
  all[0]!.go();
  all.at(-1)!.go();
  expect(leave.mock.calls).toEqual([[{ room: 'more', part: 'card' }], [{ room: 'more' }]]);
  expect(show(live([]), 'visitor')).toEqual([]);
  act(() => root.unmount());
});
