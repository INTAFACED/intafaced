// @vitest-environment happy-dom
import '../no-owner-stacks.testkit.ts';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { still } from '../../../base/known';
import type { Plug, Position } from '../../../plug';
import { Engine, Shell, useStored } from '../core';
import { DeskKeys } from '../DeskKeys';
import { defaults } from '../shortcuts';
import { WindowKeys } from './WindowKeys';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const partial = <T,>(some: Partial<T>): T => some as T;
let root: Root, win: Window, enable: (on: boolean) => void, bind: (keys: Record<string, string>) => void;
const review = vi.fn(),
  prepare = vi.fn();
function Controls() {
  [, enable] = useStored('keys-enabled', true);
  [, bind] = useStored('keys', defaults);
  return null;
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  localStorage.clear();
  document.body.innerHTML = '<div class="summit"><div class="workArea"></div></div>';
  win = window.open('', '_blank')!;
  win.document.body.innerHTML = '<div class="summit"><canvas tabindex="0"></canvas></div>';
  const plug = partial<Plug>({
    mode: 'test',
    who: still({ is: 'known', value: { as: 'person', name: 'tester', blocked: null }, at: 0 }),
    positions: still({ is: 'known', value: [partial<Position>({ market: 'BTC-PERP' })], at: 0 }),
  });
  root = createRoot(document.querySelector('.workArea')!);
  act(() =>
    root.render(
      <Engine.Provider value={plug}>
        <Shell.Provider value={{ market: 'BTC-PERP', prepare, review } as never}>
          <DeskKeys />
          <Controls />
          <WindowKeys win={win} />
        </Shell.Provider>
      </Engine.Provider>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  win.close();
  document.body.innerHTML = '';
  vi.useRealTimers();
});
const hint = () => win.document.querySelector('[role=status]')?.textContent;
function key(key: string, init: KeyboardEventInit = {}, target: Element = win.document.querySelector('canvas')!) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  act(() => void target.dispatchEvent(event));
  expect(event.defaultPrevented).toBe(false);
}
const pass = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
const words = 'Trading keys work in the main window';

// Catches: an apparently dead shortcut, or one that starts a review on the other screen.
test('a detached chart explains the key locally without forwarding even a held close', () => {
  for (const [k, shiftKey] of [
    ['b', false],
    ['S', true],
    ['5', false],
    ['Q', true],
    ['f', false],
  ] as const) {
    key(k, { shiftKey });
    expect(hint()).toBe(words);
    expect(document.body.textContent).not.toContain(words);
    pass(4500);
    key(k, { shiftKey, repeat: true });
    pass(1000);
    expect(hint()).toBe('');
  }
  expect(prepare).not.toHaveBeenCalled();
  expect(review).not.toHaveBeenCalled();
  act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b' })));
  expect(prepare).toHaveBeenCalledExactlyOnceWith({ action: 'Buy at market', market: 'BTC-PERP' });
});

test('live key preferences, editing, open reviews and browser shortcuts stay in control', () => {
  act(() => enable(false));
  key('s');
  expect(hint()).toBe('');
  act(() => {
    enable(true);
    bind({ ...defaults, 'Sell at market': 'X' });
  });
  key('s');
  for (const target of ['input', 'textarea', 'select', 'div']) {
    const el = win.document.body.appendChild(document.createElement(target));
    if (target === 'div') el.setAttribute('contenteditable', '');
    key('x', {}, el);
  }
  for (const init of [{ isComposing: true }, { repeat: true }, { metaKey: true }, { ctrlKey: true }, { altKey: true }]) key('x', init);
  key('Escape');
  key('k', { ctrlKey: true });
  key('k', { metaKey: true });
  for (const doc of [document, win.document]) {
    const dialog = doc.querySelector('.summit')!.appendChild(doc.createElement('dialog'));
    dialog.setAttribute('open', '');
    key('x');
    dialog.remove();
  }
  expect(hint()).toBe('');
  key('x');
  expect(hint()).toBe(words);
  expect(prepare).not.toHaveBeenCalled();
});
