// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { TestSessionProvider } from '../../session';
import { setDefaultPoller } from '../../../data/poll';
import NotificationsPage from './NotificationsPage';

const sessionApi = { rest: () => new Promise(() => undefined), call: () => new Promise(() => undefined) };

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setDefaultPoller(null);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  setDefaultPoller(null);
  host.remove();
});

const tabs = () => [...host.querySelectorAll<HTMLElement>('[role="tablist"][aria-label="Notification filters"] [role="tab"]')];
const press = (key: string) =>
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
const chosen = () => {
  const at = tabs().findIndex((tab) => tab === document.activeElement);
  expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual(tabs().map((_, i) => String(i === at)));
  expect(tabs().map((tab) => tab.tabIndex)).toEqual(tabs().map((_, i) => (i === at ? 0 : -1)));
  return tabs()[at]?.textContent;
};

describe('the inbox tabs', () => {
  it('Right, Left, Home and End move between All and Unread, and only the chosen tab is a Tab stop', () => {
    act(() =>
      root.render(
        <TestSessionProvider value={{ userId: null, api: sessionApi }}>
          <NotificationsPage />
        </TestSessionProvider>,
      ),
    );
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
