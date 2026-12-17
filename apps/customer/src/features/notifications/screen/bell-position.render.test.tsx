// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NOTIFY_INBOX_POLICY } from '@intafaced/contracts/notify-inbox-policy';
import { NOTIFY_UNREAD_COUNT } from '@intafaced/contracts/notify-procedures';
import { NOTIFY_LIST } from '@intafaced/contracts/notify-notify-procedures';
import { setDefaultPoller } from '../../../data/poll';
import { TestSessionProvider } from '../../session';
import { lazyBell } from '../../../app/LazyBell';
import { BellPopover } from './BellPopover';

const unread = { count: 3 };
const api = {
  call: async (record: { path?: string }) => {
    if (record.path === NOTIFY_UNREAD_COUNT.path) return { ok: true, data: { count: unread.count } };
    if (record.path === NOTIFY_INBOX_POLICY.path) return { ok: true, data: { pageSize: 20, unreadCap: 99 } };
    if (record.path === NOTIFY_LIST.path) return { ok: true, data: { items: [], nextCursor: null } };
    return { ok: false, reason: 'unreachable' };
  },
  rest: async () => ({ ok: true, data: [] }),
};
const withSession = (node: ReactNode) => <TestSessionProvider value={{ userId: 'u1', api }}>{node}</TestSessionProvider>;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | null = null;
beforeEach(() => {
  setDefaultPoller(null);
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  setDefaultPoller(null);
  document.body.innerHTML = '';
});

it('the open bell popover is placed against the window, so a page scroll never moves it under a press', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(withSession(<BellPopover path="/home" />)));
  const bell = document.querySelector<HTMLButtonElement>('[data-testid="tb-bell"]');
  expect(bell).not.toBeNull();
  await act(async () => bell!.click());
  const popup = document.querySelector('[data-testid="nf-pop"]');
  expect(popup, 'the popover opened').not.toBeNull();
  expect((popup!.parentElement as HTMLElement).style.position).toBe('fixed');
});

// Catches: a press on the bell while its panel's code still loads being dropped, so the panel never opens (the first try of
// J-algo-dev-04 #7 on main run 49092149187: signed in, pressed the bell at once, no panel). Only a browser run with a
// slow chunk shows it otherwise, and there it reads as a flaky step.
it('a bell pressed while its panel still loads opens the panel once it has loaded', async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const Bell = lazyBell(() => held.then(() => ({ default: BellPopover })));
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(withSession(<Bell path="/home" />)));
  const placeholder = document.querySelector<HTMLButtonElement>('[data-testid="tb-bell"]')!;
  expect(placeholder.getAttribute('aria-label')).toBe('Notifications');
  await act(async () => placeholder.click());
  await act(async () => {
    release();
    await held;
  });
  await vi.waitFor(() =>
    expect(document.querySelector('[data-testid="tb-bell"]')?.getAttribute('aria-label')).toBe('Notifications, 3 unread'),
  );
  expect(document.querySelector('[data-testid="nf-pop"]'), 'the panel opened').not.toBeNull();
});

// Catches: a figure drawn on the bell again, or the capped count gone from its name or panel; nothing else reads the
// bell's drawn text outside a browser, and a figure there breaks the five text sizes on every screen at once.
it('unread past the cap: the bell draws a dot with no figure, and its name and panel say the capped count (#15472)', async () => {
  unread.count = 250;
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const mounted = root;
  await act(async () => mounted.render(withSession(<BellPopover path="/home" />)));
  const bell = document.querySelector<HTMLButtonElement>('[data-testid="tb-bell"]')!;
  await vi.waitFor(() => expect(bell.getAttribute('aria-label')).toBe('Notifications, 99+ unread'));
  expect(bell.querySelector('[data-testid="tb-badge"]')).not.toBeNull();
  expect(bell.textContent).toBe('');
  await act(async () => bell.click());
  expect(document.querySelector('[data-testid="nf-pop__count"]')?.textContent).toBe('99+ new');
});
