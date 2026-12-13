// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

const unread = vi.hoisted(() => ({ count: 3 }));
vi.mock('./use-notifications', async (original) => ({
  ...(await original<typeof import('./use-notifications')>()),
  useUnreadCount: () => unread.count,
  useInboxPolicy: () => ({ status: 'ready', data: { pageSize: 20, unreadCap: 99 } }),
  useInboxView: () => ({
    inbox: {
      state: { status: 'ready', items: [], nextCursor: null },
      actionFailed: false,
      reload: () => undefined,
      readAll: async () => undefined,
    },
    state: { status: 'ready', items: [], nextCursor: null },
    markets: new Map(),
  }),
}));

import { BellPopover } from './BellPopover';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

it('the open bell popover is placed against the window, so a page scroll never moves it under a press', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<BellPopover path="/home" />));
  const bell = document.querySelector<HTMLButtonElement>('[data-testid="tb-bell"]');
  expect(bell).not.toBeNull();
  await act(async () => bell!.click());
  const popup = document.querySelector('[data-testid="nf-pop"]');
  expect(popup, 'the popover opened').not.toBeNull();
  expect((popup!.parentElement as HTMLElement).style.position).toBe('fixed');
});

// Catches: a figure drawn on the bell again, or the capped count gone from its name or panel; nothing else reads the
// bell's drawn text outside a browser, and a figure there breaks the five text sizes on every screen at once.
it('unread past the cap: the bell draws a dot with no figure, and its name and panel say the capped count (#15472)', async () => {
  unread.count = 250;
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<BellPopover path="/home" />));
  const bell = document.querySelector<HTMLButtonElement>('[data-testid="tb-bell"]')!;
  expect(bell.getAttribute('aria-label')).toBe('Notifications, 99+ unread');
  expect(bell.querySelector('[data-testid="tb-badge"]')).not.toBeNull();
  expect(bell.textContent).toBe('');
  await act(async () => bell.click());
  expect(document.querySelector('[data-testid="nf-pop__count"]')?.textContent).toBe('99+ new');
});

// Catches: a press on the bell while its code still loads doing nothing; the placeholder bell hands that press on, so
// the bell that arrives opens at once.
it('a bell pressed while it loads opens when it arrives', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<BellPopover path="/home" startOpen />));
  expect(document.querySelector('[data-testid="nf-pop"]'), 'the popover opened').not.toBeNull();
});
