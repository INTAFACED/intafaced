// @vitest-environment happy-dom
// The inbox's All and Unread tabs are a WAI-ARIA tab list: the arrows, Home and End choose the tab they reach, and only
// the chosen tab is in the Tab order.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The inbox's reads stay loading: only the tab row is under test.
vi.mock('./use-notifications', () => ({
  useInboxPolicy: () => ({ status: 'loading' }),
  useInboxView: () => ({ state: { status: 'loading' }, inbox: { reload: () => undefined, readAll: async () => undefined }, markets: [] }),
}));

import NotificationsPage from './NotificationsPage';

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const tabs = () => [...host.querySelectorAll<HTMLElement>('[role="tablist"] [role="tab"]')];
const press = (key: string) =>
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
/** The tab that is focused, once it is the one selected and the only one in the Tab order. */
const chosen = () => {
  const at = tabs().findIndex((tab) => tab === document.activeElement);
  expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual(tabs().map((_, i) => String(i === at)));
  expect(tabs().map((tab) => tab.tabIndex)).toEqual(tabs().map((_, i) => (i === at ? 0 : -1)));
  return tabs()[at]?.textContent;
};

describe('the inbox tabs', () => {
  it('Right, Left, Home and End move between All and Unread, and only the chosen tab is a Tab stop', () => {
    act(() => root.render(<NotificationsPage />));
    act(() => tabs()[0]!.focus());
    expect(chosen()).toBe('All');
    press('ArrowRight');
    expect(chosen()).toBe('Unread');
    press('ArrowRight');
    expect(chosen()).toBe('All');
    press('ArrowLeft');
    expect(chosen()).toBe('Unread');
    press('Home');
    expect(chosen()).toBe('All');
    press('End');
    expect(chosen()).toBe('Unread');
  });
});
