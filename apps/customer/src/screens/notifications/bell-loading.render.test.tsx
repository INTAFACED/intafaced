// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

// The bell's reads, answered here: three unread, and the inbox still on its way. No service is contacted.
vi.mock('./use-notifications', async (original) => ({
  ...(await original<typeof import('./use-notifications')>()),
  useUnreadCount: () => 3,
  useInboxPolicy: () => ({ status: 'loading' }),
  useInboxView: () => ({
    inbox: { state: { status: 'loading' }, actionFailed: false, reload: () => undefined, readAll: async () => undefined },
    state: { status: 'loading' },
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

// While the inbox loads, the popover stands in the kit's ghost rows, each `--lit-row-h` tall like the rows that replace
// them, so nothing moves when they arrive; a fixed-height skeleton would not follow the row. The heights themselves are
// measured in a real browser by the harness test "bell: empty, loading, error with Try again, and a refused answer"
// (notifications.pw.mjs).
it('the loading bell popover shows three of the kit ghost rows, never a fixed-height skeleton', async () => {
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
  const loading = popup!.querySelector('[data-kind="loading"]');
  expect(loading?.getAttribute('role')).toBe('status');
  expect(loading?.getAttribute('aria-label')).toBe('Latest notifications');
  expect(loading!.querySelectorAll('.lt-ghost-item')).toHaveLength(3);
  expect(loading!.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(0);
});
