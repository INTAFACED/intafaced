// @vitest-environment happy-dom
import './no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createPortal } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { still } from '../../base/known';
import { keeper } from '../../live/kept';
import type { Plug } from '../../plug';
import { Engine, Shell } from './core';
import { DeskKeys } from './DeskKeys';
import { defaults } from './shortcuts';
import { Keys } from './Workspace';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
const prepare = vi.fn();
let root: Root;
/** What a tab of this browser keeps: each has its own memory, and only localStorage is the same. */
const tab = (name = 'ann') => {
  const kept = keeper({ read: () => name, watch: () => () => {} });
  return { kept, keys: kept('desk:keys', defaults), on: kept('desk:keys-enabled', true) };
};
/** The browser tells this tab that another one wrote. */
const told = () => act(() => void window.dispatchEvent(new StorageEvent('storage')));
const press = (key: string) => act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key })));

beforeEach(() => {
  localStorage.clear();
  prepare.mockClear();
  document.body.innerHTML = '<div class="summit"><div class="workArea"></div></div>';
  const plug = partial<Plug>({
    mode: 'test',
    who: still({ is: 'known', value: { as: 'person', name: 'ann', blocked: null }, at: 0 }),
    positions: still({ is: 'known', value: [], at: 0 }),
    kept: tab().kept,
  });
  root = createRoot(document.querySelector('.workArea')!);
  act(() =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ market: 'BTC-PERP', prepare } as never}>
          <DeskKeys />
          {/* Outside the desk: a window over it takes every key. */}
          {createPortal(<Keys />, document.body)}
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  localStorage.clear();
});

// Catches: trading keys turned off in one tab still open orders in the other one until it is reloaded.
test('trading keys turned off or on in one tab are so in the other', () => {
  const other = tab();
  other.on.set(false);
  told();
  press('b');
  expect(prepare).not.toHaveBeenCalled();
  expect(document.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(false);
  other.on.set(true);
  told();
  press('b');
  expect(prepare).toHaveBeenCalledExactlyOnceWith({ action: 'Buy at market', market: 'BTC-PERP' });
});

test('a key changed in one tab counts in the other, and a change there keeps it', () => {
  tab().keys.set({ ...defaults, 'Buy at market': 'X' });
  told();
  press('b');
  expect(prepare).not.toHaveBeenCalled();
  press('x');
  expect(prepare).toHaveBeenCalledExactlyOnceWith({ action: 'Buy at market', market: 'BTC-PERP' });
  const sell = [...document.querySelectorAll('.shortcut')][Object.keys(defaults).indexOf('Sell at market')]!;
  act(() => void sell.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  act(() => void sell.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', bubbles: true })));
  expect(tab().keys.read()).toMatchObject({ value: { 'Buy at market': 'X', 'Sell at market': 'Y' } });
});

test('the keys of another person in this browser change nothing here', () => {
  tab('bob').on.set(false);
  told();
  press('b');
  expect(prepare).toHaveBeenCalledOnce();
});
