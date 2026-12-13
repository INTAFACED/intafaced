// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../features/session/session', async (original) => {
  const real = await original<typeof import('../features/session/session')>();
  const api = { query: () => new Promise(() => undefined), call: () => new Promise(() => undefined) };
  return { ...real, useSession: () => ({ session: null, restoring: false, api }) as never, useApi: () => api as never };
});

import { barSlot } from '../shared/bar-slots';
import { TopBar } from './TopBar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root.render(
      <>
        <TopBar path="/trade/futures" onSignOut={() => undefined} />
        <header>
          <span ref={barSlot.links} />
          <span ref={barSlot.notices} />
          <span ref={barSlot.account} />
        </header>
      </>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const logoKey = () => {
  const key = host.querySelector<HTMLButtonElement>('button[aria-label="Main navigation"]');
  if (!key) throw new Error("no logo menu key in the desk's bar");
  return key;
};
const menu = () => host.querySelector('nav[aria-label="Main navigation"]');
const pointerMove = (target: Element, pointerType: string) =>
  act(() => {
    target.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType }));
  });

it("a newly drawn logo key of the desk's bar under a pointer that has not moved keeps its menu closed", () => {
  const key = logoKey();
  act(() => {
    key.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: null }));
  });
  expect(menu()).toBeNull();
});

it('the pointer moving over the logo key, by mouse or touch, opens nothing; a press opens its menu', () => {
  const key = logoKey();
  pointerMove(key, 'touch');
  expect(menu()).toBeNull();
  pointerMove(key, 'mouse');
  expect(menu()).toBeNull();
  act(() => key.click());
  expect(menu()).not.toBeNull();
  expect(key.getAttribute('aria-expanded')).toBe('true');
});
