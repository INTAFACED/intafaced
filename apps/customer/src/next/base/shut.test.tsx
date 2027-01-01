// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useShutBehind } from './shut';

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
