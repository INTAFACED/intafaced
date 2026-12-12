// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

const unread = vi.hoisted((): { count: number | null } => ({ count: 3 }));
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

it.each([
  { count: 3, spoken: 'Notifications, 3 unread', panel: '3 new' },
  { count: 250, spoken: 'Notifications, 99+ unread', panel: '99+ new' },
  { count: 0, spoken: 'Notifications', panel: undefined },
  { count: null, spoken: 'Notifications', panel: undefined },
])(
  '$count unread: the bell draws a dot with no figure, and its name and panel say the count (#15472)',
  async ({ count, spoken, panel }) => {
    unread.count = count;
    const host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(<BellPopover path="/home" />));
    const bell = document.querySelector<HTMLButtonElement>('[data-testid="tb-bell"]')!;
    expect(bell.getAttribute('aria-label')).toBe(spoken);
    expect(bell.textContent).toBe('');
    expect(bell.querySelector('[data-testid="tb-badge"]') !== null).toBe(Boolean(count));
    await act(async () => bell.click());
    expect(document.querySelector('[data-testid="nf-pop__count"]')?.textContent).toBe(panel);
  },
);
