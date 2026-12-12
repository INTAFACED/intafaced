// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('./use-notifications', () => ({
  useInboxPolicy: () => ({ status: 'loading' }),
  useInboxView: () => ({ state: { status: 'loading' }, inbox: { reload: () => undefined, readAll: async () => undefined }, markets: [] }),
}));

import NotificationsPage from './NotificationsPage';
import NotificationsScreen from './index';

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
const chosen = () => {
  const at = tabs().findIndex((tab) => tab === document.activeElement);
  expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual(tabs().map((_, i) => String(i === at)));
  expect(tabs().map((tab) => tab.tabIndex)).toEqual(tabs().map((_, i) => (i === at ? 0 : -1)));
  return tabs()[at]?.textContent;
};

describe('the inbox page', () => {
  // Catches: /notifications falling back to the old kit's record list; the journeys read its words and test ids, which both looks carry, not the app scope.
  it('is drawn in the app system: its page head, the four parts as links with Inbox current, and the inbox as one panel', () => {
    act(() => root.render(<NotificationsScreen path="/notifications" search="" params={{}} />));
    const scope = host.querySelector('[data-system="app"]');
    expect(scope?.querySelector('h1')?.textContent).toBe('Notifications');
    const nav = scope?.querySelector('nav[aria-label="Notifications sections"]');
    expect([...(nav?.querySelectorAll('a') ?? [])].map((a) => [a.textContent, a.getAttribute('aria-current')])).toEqual([
      ['Inbox', 'page'],
      ['Price alerts', null],
      ['Preferences', null],
      ['Delivery history', null],
    ]);
    const panel = scope?.querySelector('section.app-panel');
    expect(panel?.querySelector('h2')?.textContent).toBe('Inbox');
    expect(panel?.querySelector('[data-testid="nf-card"] [data-kind="loading"] .app-skel')).not.toBeNull();
  });
});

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
