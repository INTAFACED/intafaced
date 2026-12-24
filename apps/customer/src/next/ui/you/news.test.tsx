// @vitest-environment happy-dom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Inbox, Message } from '../../plug/markets.ts';
import type { Plug } from '../../plug.ts';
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
