// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Account, Known, Plug, Position } from '../../plug.ts';
import type { Inbox, Message } from '../../plug/markets.ts';
import type { Standing } from '../../plug/person.ts';
import { HouseIs } from '../columns/kit.tsx';
import { NewDot, NewMark } from './new-mark.tsx';

const partial = <T,>(one: Partial<T>): T => one as T;
const known = <T,>(value: T): Known<T> => ({ is: 'known', value, at: 0 });
function cell<T>(now: Known<T>) {
  const heard = new Set<() => void>();
  return {
    read: () => now,
    watch: vi.fn((f: () => void) => {
      heard.add(f);
      return () => void heard.delete(f);
    }),
    say(next: Known<T>) {
      now = next;
      for (const f of heard) f();
    },
    heard,
  };
}
const LOADING = { is: 'loading' } as const,
  frozen = known(partial<Standing>({ is: 'frozen' })),
  news = (weight: Message['weight']): Known<Inbox> =>
    known(partial<Inbox>({ unread: 2, list: [partial<Message>({ read: false, weight })] }));
function house() {
  const account = cell<Account>(LOADING),
    positions = cell<readonly Position[]>(LOADING),
    standing = cell<Standing>(frozen),
    inbox = cell<Inbox>(news('urgent')),
    plug = partial<Plug>({
      account,
      positions,
      person: partial<NonNullable<Plug['person']>>({ standing }),
      daily: partial<NonNullable<Plug['daily']>>({ inbox: partial<NonNullable<Plug['daily']>['inbox']>(inbox) }),
    });
  return { plug, account, positions, standing, inbox };
}
let root: Root;
const draw = (plug: Plug, what = <NewMark />): Promise<void> =>
    act(async () => root.render(<HouseIs value={partial<ComponentProps<typeof HouseIs>['value']>({ plug })}>{what}</HouseIs>)),
  /** Moves the test's own clock on: nothing really waits. */ passes = (ms: number): Promise<void> =>
    act(async () => void (await vi.advanceTimersByTimeAsync(ms))),
  words = (): (string | null)[] => [
    document.querySelector('.y-frozen')?.textContent ?? null,
    document.querySelector('.y-new')?.getAttribute('aria-label') ?? null,
  ];
const BOTH = ['Frozen', '2 new, one can’t wait'];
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

// Catches: the questions of the signs going out among those the first figures of Home wait for.
it('asks for what the signs say only once the page stands, and then shows both', async () => {
  const { plug, account, positions, standing, inbox } = house();
  await draw(plug);
  await passes(1_000);
  await act(async () => account.say(known(partial<Account>({}))));
  await passes(1_000);
  expect(standing.watch).not.toHaveBeenCalled();
  expect(inbox.watch).not.toHaveBeenCalled();
  await act(async () => positions.say(known([])));
  await passes(500);
  expect(words()).toEqual(BOTH);
});

// Catches: a frozen account that nobody is told about, because the exchange doesn't answer.
it('says that the account is frozen although the account’s figures never come', async () => {
  const { plug } = house();
  await draw(plug);
  await passes(2_900);
  expect(words()).toEqual([null, null]);
  await passes(200);
  expect(words()).toEqual(BOTH);
});

it('shows the sign at once in the next room, and asks nothing for a page that was left before it stood', async () => {
  const left = house();
  await draw(left.plug);
  await act(async () => left.positions.say(known([])));
  await act(async () => left.account.say(known(partial<Account>({}))));
  await draw(left.plug, <p />);
  await passes(10_000);
  expect(left.inbox.watch).not.toHaveBeenCalled();
  await draw(left.plug);
  await passes(500);
  expect(words()).toEqual(BOTH);
  await draw(left.plug, <p />);
  expect(left.inbox.heard.size + left.standing.heard.size).toBe(0);
  await draw(left.plug, <NewDot />);
  expect(words()).toEqual([null, BOTH[1]]);
});

// Catches: the last person's sign standing at the next one's name.
it('takes both away as soon as they belong to somebody else', async () => {
  const { plug, account, positions, standing, inbox } = house();
  account.say(known(partial<Account>({})));
  positions.say(known([]));
  await draw(plug);
  await passes(500);
  expect(words()).toEqual(BOTH);
  await act(async () => {
    standing.say(LOADING);
    inbox.say(LOADING);
  });
  expect(words()).toEqual([null, null]);
  await act(async () => inbox.say(news('calm')));
  expect(words()).toEqual([null, '2 new']);
});
