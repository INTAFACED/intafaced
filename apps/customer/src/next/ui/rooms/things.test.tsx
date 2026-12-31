// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { still } from '../../base/known.ts';
import type { Plug } from '../../plug.ts';
import { HouseIs } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';
import { useThings, type Things } from './things.ts';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(fields: Partial<T>): T => fields as T;
const live = <T,>(value: T) => still({ is: 'known' as const, value, at: 1 });

// Catches: a line of the list that changes the address and opens nothing, as Protected money did: the account is a page over a room and no room (#20930).
it.each([true, false])('opens every line as a room that stands here, or as a page over the list (phone: %s)', (phone) => {
  const [open, leave, root] = [vi.fn<(page: Page) => void>(), vi.fn(), createRoot(document.createElement('div'))],
    card = { name: 'card', title: 'Card', called: [], also: '', tells: 'Pay anywhere.', sign: 'card', under: 'pay' } as const,
    plug = partial<Plug>({
      mode: 'test',
      who: live({ as: 'person', name: null, blocked: null }) as Plug['who'],
      nextDoor: live([{ name: 'lab' }, { name: 'follow' }, { name: 'onchain' }]),
      lab: partial<NonNullable<Plug['lab']>>({}),
      follow: partial<NonNullable<Plug['follow']>>({}),
      fromWallet: partial<NonNullable<Plug['fromWallet']>>({}),
      replay: partial<NonNullable<Plug['replay']>>({}),
      protected: partial<NonNullable<Plug['protected']>>({ here: live(true), accounts: live([]) }),
      more: { rooms: live([card]), goes: live([]), part: () => Promise.reject(new Error('the list asked for a room')) },
    });
  let all: readonly Things[] = [];
  const Shown = () => ((all = useThings(plug, open, phone)), null);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({ plug, leave })}>
        <Shown />
      </HouseIs.Provider>,
    ),
  );
  const lines = all.flatMap((one) => one.all);
  expect(lines.map(({ title }) => title)).toEqual(
    expect.arrayContaining(['Card', 'Buy a coin', 'Protected money', 'Withdraw', 'Follow a trader']),
  );
  for (const { title, off, go } of lines) {
    if (off) continue;
    open.mockClear();
    leave.mockClear();
    go();
    expect(open.mock.calls.length + leave.mock.calls.length, title).toBe(1);
    // The rooms that `leave` of both products walks to by itself. The desk is another product, and a phone has a page for it.
    for (const [to] of leave.mock.calls) expect(['replay', 'lab', 'follow', 'more', 'desk'], title).toContain(to.room);
  }
  lines.find(({ title }) => title === 'Protected money')?.go();
  expect(open).toHaveBeenLastCalledWith({ k: 'account', act: { do: 'protect' } });
  act(() => root.unmount());
});
