// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ALONE_TITLE } from '../../base/alone-of.ts';
import { KEPT_TITLE } from '../../base/kept-title.ts';
import { still } from '../../base/known.ts';
import type { Plug } from '../../plug.ts';
import type { MoreRoom } from '../../plug/more.ts';
import { HouseIs } from '../columns/kit.tsx';
import type { Page } from '../columns/trail.ts';
import { Rooms as Laptop } from './laptop.tsx';
import { Rooms as Phone } from './phone.tsx';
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
      more: { rooms: live([card]), goes: live([]), holds: live([]), part: () => Promise.reject(new Error('the list asked for a room')) },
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

const AI = {
  name: 'ai',
  title: 'Your AI',
  called: [],
  also: '',
  tells: 'It works inside your limits.',
  sign: 'chart',
  under: 'trade',
} as const;
const CARD = { name: 'card', title: 'Card', called: [], also: '', tells: 'Pay anywhere.', sign: 'card', under: 'pay' } as const;
/** The titles of the list, by the words they stand under. */
function listed({ rooms, isKeptHere }: { rooms: readonly MoreRoom[]; isKeptHere: boolean }) {
  const root = createRoot(document.createElement('div')),
    plug = partial<Plug>({
      mode: 'test',
      who: live({ as: 'person', name: null, blocked: null }) as Plug['who'],
      nextDoor: live([
        { name: 'lab' },
        { name: 'payouts', page: 'https://example.test/payouts' },
        { name: 'desks', page: 'https://example.test/desks' },
      ]),
      lab: partial<NonNullable<Plug['lab']>>({}),
      alone: partial<NonNullable<Plug['alone']>>({}),
      replay: partial<NonNullable<Plug['replay']>>({}),
      protected: partial<NonNullable<Plug['protected']>>({ here: live(isKeptHere), accounts: live([]) }),
      more: { rooms: live(rooms), goes: live([]), holds: live([]), part: () => Promise.reject(new Error('the list asked for a room')) },
    });
  let all: readonly Things[] = [];
  const Shown = () => ((all = useThings(plug, () => undefined, false)), null);
  act(() =>
    root.render(
      <HouseIs.Provider value={partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({ plug, leave: () => undefined })}>
        <Shown />
      </HouseIs.Provider>,
    ),
  );
  act(() => root.unmount());
  return Object.fromEntries(all.map((one) => [one.under, one.all.map(({ title }) => title)]));
}

// Catches: a list that begins with the desks a few people need, and the button that stops everything between two ways to begin.
it('begins with what people do most, and ends with what stops everything', () => {
  const { trade, pay } = listed({ rooms: [AI, CARD], isKeptHere: true });
  expect(pay).toEqual(['Send money', 'Add money', 'Withdraw', 'Card', 'Payout desk', 'Partner desk']);
  expect(trade![0]).toBe('Buy a coin');
  expect(trade!.at(-1)).toBe(ALONE_TITLE);
  expect(trade).toContain('Your AI');
});

// Catches: a line for a part that doesn't run here, or that this person isn't let into yet.
it('names only what opens here for this person', () => {
  const all = (of: Parameters<typeof listed>[0]) => Object.values(listed(of)).flat();
  expect(all({ rooms: [AI, CARD], isKeptHere: true })).toEqual(expect.arrayContaining(['Your AI', 'Card', KEPT_TITLE]));
  expect(all({ rooms: [AI, { ...CARD, closed: true }], isKeptHere: true })).not.toContain('Card');
  const none = all({ rooms: [], isKeptHere: false });
  for (const title of ['Your AI', 'Card', KEPT_TITLE]) expect(none).not.toContain(title);
});

// Catches: an address of a room that isn't open that doesn't say which one it is, or leads nowhere, and a list under a room that is only on its way.
it.each([
  ['laptop', Laptop],
  ['phone', Phone],
] as const)('names a room that isn’t open, with what they can do instead under it (%s)', (_size, Rooms) => {
  const says = (rooms: ReturnType<NonNullable<Plug['more']>['rooms']['read']>): string => {
    const host = document.createElement('div'),
      root = createRoot(host),
      none = () => undefined,
      plug = partial<Plug>({
        mode: 'test',
        who: live({ as: 'person', name: null, blocked: null }) as Plug['who'],
        more: {
          rooms: still(rooms),
          goes: live([]),
          holds: live([]),
          part: () => Promise.reject(new Error('a room that isn’t open was asked for')),
        },
      });
    act(() =>
      root.render(
        <HouseIs.Provider value={partial<NonNullable<ComponentProps<typeof HouseIs.Provider>['value']>>({ plug, leave: none, open: none })}>
          <Rooms plug={plug} at="savings" to={none} door={none} back={none} />
        </HouseIs.Provider>,
      ),
    );
    const all = host.textContent ?? '';
    act(() => root.unmount());
    return all;
  };
  const shut = says({ is: 'known', value: [CARD], at: 1 });
  expect(shut).toContain('Savings');
  expect(shut).toContain('This isn’t open right now.');
  expect(shut).toContain('Buy a coin');
  expect(says({ is: 'unknown', why: 'No answer.' })).toContain('We can’t check right now');
  expect(says({ is: 'loading' })).not.toContain('Buy a coin');
});
