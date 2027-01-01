/** Catches: money of a copied trader in Money, and a button there that opens a page which doesn't have it. */
// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Known, Plug } from '../../plug.ts';
import type { FollowPart } from '../../plug/follow.ts';
import type { FollowCopies } from '../../plug/follow-copy.ts';
import { AlonePages } from './alone-pages.tsx';

const box = document.createElement('div');
let root = createRoot(box);
beforeEach(() => void (root = createRoot(box)));
afterEach(() => act(() => root.unmount()));

const partial = <T,>(some: Partial<T>): T => some as T;
const live = <T,>(now: Known<T>) => ({ read: () => now, watch: () => () => {} });
const is = <T,>(value: T) => live({ is: 'known', value, at: 0 } as Known<T>);
const idea = (worth: string | null, unread = false) => ({ id: 'i', worth, unread });
const copy = (id: string, state: 'running' | 'over', left: string | null) => ({ id, state, left });
function pages(runs: unknown, all: unknown) {
  const leave = vi.fn();
  const plug = partial<Plug>({
    nextDoor: is([{ name: 'follow' }]) as Plug['nextDoor'],
    alone: partial<NonNullable<Plug['alone']>>({ runs: runs as NonNullable<Plug['alone']>['runs'] }),
    follow: partial<FollowPart>({ copies: partial<FollowCopies>({ all: all as FollowCopies['all'] }) }),
  });
  act(() =>
    root.render(
      <AlonePages
        plug={plug}
        leave={leave}
        row={({ id, name, go }) => (
          <button key={id} onClick={go}>
            {name}
          </button>
        )}
      />,
    ),
  );
  const buttons = [...box.querySelectorAll('button')];
  return { names: buttons.map((one) => one.textContent), press: (at: number) => act(() => buttons[at]!.click()), leave };
}

it('leads to the copy itself when only one copied trader has money there, also once it is over', () => {
  for (const one of [copy('c', 'running', '1000'), copy('c', 'over', '987.59'), copy('c', 'over', 'unread')]) {
    const { names, press, leave } = pages(is([]), is([one]));
    expect(names).toEqual(['Open your copy']);
    press(0);
    expect(leave.mock.calls).toEqual([[{ room: 'follow', part: 'copy:c' }]]);
  }
});
it('offers both pages when both have money, and only the ideas once the copies brought theirs home', () => {
  const copies = [copy('a', 'running', '500'), copy('b', 'over', '20')];
  const both = pages(is([idea('490.5')]), is(copies));
  expect(both.names).toEqual(['Open your ideas', 'Open your copies']);
  both.press(1);
  expect(both.leave.mock.calls).toEqual([[{ room: 'follow' }]]);
  expect(pages(is([idea('490.5')]), is([copy('a', 'over', null)])).names).toEqual(['Open your ideas']);
  expect(pages(is([idea('0')]), is(copies)).names).toEqual(['Open your copies']);
});
it('offers every page whose list can’t be read', () => {
  const dark = live({ is: 'loading' });
  expect(pages(dark, dark).names).toEqual(['Open your ideas', 'Open your copies']);
  expect(pages(is([idea(null, true)]), is([])).names).toEqual(['Open your ideas']);
});
