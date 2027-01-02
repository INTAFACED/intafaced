// @vitest-environment happy-dom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useShutBehind, useShutBeside } from './shut';

let host: HTMLElement, root: Root;
const heard = vi.fn();
function Page({ shut }: { shut: boolean }) {
  useShutBehind(shut);
  return (
    <>
      <div data-shut={shut ? '' : undefined}>
        <button id="buy" type="button" onFocus={heard} onPointerDown={heard} onClick={heard} />
      </div>
      <div role="dialog">
        <input id="first" />
        <button id="last" type="button" />
      </div>
    </>
  );
}
const show = (shut: boolean) => act(async () => root.render(<Page shut={shut} />));
const at = (id: string): HTMLElement => document.getElementById(id)!;
/** A press of a person, which the page can't make up by itself. */
function press(el: HTMLElement, type: string): Event {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'isTrusted', { value: true });
  el.dispatchEvent(e);
  return e;
}

beforeEach(() => {
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  heard.mockClear();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

test('behind a window nobody stands, and the focus goes back to where it was', async () => {
  await show(false);
  at('buy').focus();
  expect(document.activeElement).toBe(at('buy'));
  await show(true);
  expect(document.activeElement).toBe(document.body);
  at('first').focus();
  heard.mockClear();
  at('buy').focus();
  expect(document.activeElement).toBe(at('first'));
  expect(heard).not.toHaveBeenCalled();
});

test('Tab out of the window comes round to its beginning, never to a button behind it', async () => {
  await show(true);
  at('last').focus();
  at('last').dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
  at('buy').focus();
  expect(document.activeElement).toBe(at('first'));
  at('first').dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
  at('buy').focus();
  expect(document.activeElement).toBe(at('last'));
});

test('a press behind the window does nothing, and works again once it is gone', async () => {
  await show(true);
  for (const type of ['pointerdown', 'click']) expect(press(at('buy'), type).defaultPrevented).toBe(true);
  expect(heard).not.toHaveBeenCalled();
  await show(false);
  press(at('buy'), 'click');
  expect(heard).toHaveBeenCalledTimes(1);
});

/** Whether the browser still moves the focus by itself: past the last button that leads out of the page. */
const tab = (shiftKey = false): boolean =>
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true }));

// Catches: Tab on the last button of a phone's sheet leaving the page, where the next key begins nowhere (#23728); the test above only meets a button behind it.
test('Tab goes round in a sheet with nothing behind its last button', async () => {
  await show(true);
  at('last').focus();
  expect(tab()).toBe(false);
  expect(document.activeElement).toBe(at('first'));
  expect(tab()).toBe(true);
  expect(tab(true)).toBe(false);
  expect(document.activeElement).toBe(at('last'));
  expect(tab(true)).toBe(true);
});

function Room({ open }: { open: boolean }) {
  return (
    <>
      <header>
        <button id="search" type="button" />
      </header>
      <main>
        <button id="buy" type="button" onFocus={heard} />
      </main>
      {open ? <Sheet /> : null}
    </>
  );
}
function Sheet() {
  const box = useRef<HTMLDivElement>(null);
  useShutBeside(box);
  return (
    <div id="sheet" role="dialog" tabIndex={-1} ref={box}>
      <button id="first" type="button" />
      <button id="last" type="button" />
    </div>
  );
}
// Catches: Shift+Tab from a sheet of the laptop reaching Home behind it, or Home staying shut after it (#23728).
test('a sheet beside the page shuts it, and opens it again', async () => {
  const draw = (open: boolean) => act(async () => root.render(<Room open={open} />));
  await draw(false);
  at('buy').focus();
  await draw(true);
  const page = host.querySelector('main')!;
  expect([page.hasAttribute('data-shut'), page.getAttribute('aria-hidden')]).toEqual([true, 'true']);
  // From the sheet itself, which has the focus when it opens, as from its first button.
  for (const from of ['sheet', 'first']) {
    at(from).focus();
    expect(tab(true)).toBe(false);
    expect(document.activeElement).toBe(at('last'));
  }
  heard.mockClear();
  at('buy').focus();
  expect(document.activeElement).toBe(at('last'));
  expect(heard).not.toHaveBeenCalled();
  // Search lies over the sheet and is still reached by its key.
  at('search').focus();
  expect(document.activeElement).toBe(at('search'));
  await draw(false);
  expect([page.hasAttribute('data-shut'), page.hasAttribute('aria-hidden')]).toEqual([false, false]);
  at('buy').focus();
  expect(document.activeElement).toBe(at('buy'));
});
