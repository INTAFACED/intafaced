// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';

// The popover's chunk is held until the test lets it arrive, as a slow network holds it right after a page opens.
const chunk = vi.hoisted(() => {
  let arrive: () => void = () => undefined;
  const arrived = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  return { arrived, arrive: () => arrive() };
});
vi.mock('../features/notifications/screen/BellPopover', async () => {
  await chunk.arrived;
  return await vi.importActual<typeof import('../features/notifications/screen/BellPopover')>(
    '../features/notifications/screen/BellPopover',
  );
});
vi.mock('../features/notifications/screen/use-notifications', async (original) => ({
  ...(await original<typeof import('../features/notifications/screen/use-notifications')>()),
  useUnreadCount: () => 1,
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

import { LazyBell } from './LazyBell';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
});

// Catches: the stand-in bell drawn while the popover loads taking a press and doing nothing, so a press right after Home
// opens never opens the inbox (J-home-ia-11 #4, issue 15713).
it('a press on the bell while its popover is still loading opens the inbox once it loads', async () => {
  const host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(<LazyBell path="/home" />));
  const standIn = document.querySelector<HTMLButtonElement>('[data-testid="tb-bell"]');
  expect(standIn, 'the stand-in bell is drawn while the popover loads').not.toBeNull();
  expect(standIn!.getAttribute('aria-label')).toBe('Notifications');
  await act(async () => standIn!.click());
  expect(document.querySelector('[data-testid="nf-pop"]'), 'not open before the popover arrives').toBeNull();

  // The chunk arrives; once its import settles React draws the real bell in the stand-in's place.
  chunk.arrive();
  await act(async () => {
    await import('../features/notifications/screen/BellPopover');
  });
  const loaded = () => document.querySelector('[data-testid="tb-bell"]')?.getAttribute('aria-label') === 'Notifications, 1 unread';
  expect(loaded(), 'the real bell replaced the stand-in').toBe(true);
  expect(document.querySelector('[data-testid="nf-pop"]'), 'the press opened the inbox').not.toBeNull();
});
