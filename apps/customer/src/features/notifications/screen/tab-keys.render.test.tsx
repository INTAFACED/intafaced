// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('./use-notifications', () => ({
  useUnreadCount: () => null,
  useInboxPolicy: () => ({ status: 'loading' }),
  useInboxView: () => ({ state: { status: 'loading' }, inbox: { reload: () => undefined, readAll: async () => undefined }, markets: [] }),
}));
vi.mock('./use-centre', () => ({ useCentre: () => ({ load: { status: 'loading' }, reload: () => undefined, mute: async () => true }) }));
vi.mock('./use-category-prefs', () => ({
  useCategoryPrefs: () => ({ load: { status: 'loading' }, reload: () => undefined, set: async () => 'saved' }),
}));

import { SessionProvider } from '../../session';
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

const tabs = () => [...host.querySelectorAll<HTMLElement>('[role="tablist"][aria-label="Notification filters"] [role="tab"]')];
const press = (key: string) =>
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
const chosen = () => {
  const at = tabs().findIndex((tab) => tab === document.activeElement);
  expect(tabs().map((tab) => tab.getAttribute('aria-selected'))).toEqual(tabs().map((_, i) => String(i === at)));
  expect(tabs().map((tab) => tab.tabIndex)).toEqual(tabs().map((_, i) => (i === at ? 0 : -1)));
  return tabs()[at]?.textContent;
};

describe('the inbox page', () => {
  // Catches: /notifications falling back to the old kit's record list, or losing the drawn screen's parts: the journeys read
  // the inbox's words and test ids, and the drawing puts the inbox beside the ways we reach you and the category table.
  it('is drawn in the app system: its page head, Inbox and Preferences for a phone, and the four drawn panels', () => {
    act(() =>
      root.render(
        <SessionProvider>
          <NotificationsScreen path="/notifications" search="" params={{}} />
        </SessionProvider>,
      ),
    );
    const scope = host.querySelector('[data-system="app"]');
    expect(scope?.querySelector('h1')?.textContent).toBe('Notifications');
    expect(scope?.querySelector('nav[aria-label="Notifications sections"]')).toBeNull();
    const panes = scope?.querySelector('[role="tablist"][aria-label="Notifications sections"]');
    expect([...(panes?.querySelectorAll('[role="tab"]') ?? [])].map((tab) => [tab.textContent, tab.getAttribute('aria-selected')])).toEqual(
      [
        ['Inbox', 'true'],
        ['Preferences', 'false'],
      ],
    );
    expect([...(scope?.querySelectorAll('section.app-panel > .app-panel__head h2') ?? [])].map((h) => h.firstChild?.textContent)).toEqual([
      'Inbox',
      'Ways we reach you',
      'What reaches you, by category',
    ]);
    const panel = scope?.querySelector('section.app-panel');
    expect(panel?.querySelector('[data-testid="nf-card"] [data-kind="loading"] .app-skel')).not.toBeNull();
  });
});

describe('the inbox tabs', () => {
  it('Right, Left, Home and End move between All and Unread, and only the chosen tab is a Tab stop', () => {
    act(() =>
      root.render(
        <SessionProvider>
          <NotificationsPage />
        </SessionProvider>,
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
