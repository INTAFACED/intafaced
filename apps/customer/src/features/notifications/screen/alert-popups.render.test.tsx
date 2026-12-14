// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi, beforeEach } from 'vitest';
import { ToastProvider } from '@intafaced/ui/lit';
import { createPoller } from '../../../data/poll';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const sounds = vi.hoisted(() => [] as string[]);
const fired = vi.hoisted(() => ({ items: [] as unknown[] }));
vi.mock('../../../shared/tone', async (original) => ({
  ...(await original<typeof import('../../../shared/tone')>()),
  playTone: async (notes: readonly number[]) => void sounds.push(notes.join(',')),
}));
vi.mock('./notify-api', async (original) => ({
  ...(await original<typeof import('./notify-api')>()),
  listNotifications: async () => ({ ok: true, data: { items: fired.items, nextCursor: null } }),
}));
const env = vi.hoisted(() => ({ current: null as unknown }));
vi.mock('./data', async (original) => ({ ...(await original<typeof import('./data')>()), useDataEnv: () => env.current }));

import { AlertPopups } from './AlertPopups';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()));
  roots.length = 0;
  document.body.innerHTML = '';
  localStorage.clear();
  sounds.length = 0;
});

function tab() {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  return { host, root };
}

it('a fired alert pops up with its text and the alert tone, once across two open tabs', async () => {
  fired.items = [
    {
      id: '6f1c3c2e-8f43-4c8f-9a39-2b7a1f0e5d11',
      userId: 'u1',
      kind: 'alert.price.crossed',
      titleKey: 'notify.alert.price.crossed.title',
      bodyKey: 'notify.alert.price.fired.body',
      title: 'Price alert',
      body: 'BTC-PERP crossed above 53576 (mark 53590) at 2026-12-04 02:04:01 UTC.',
      params: { firedAt: '2026-12-04 02:04:01 UTC' },
      href: '/markets/BTC-PERP',
      severity: 'action',
      readAt: null,
      createdAt: new Date(TEST_NOW_MS).toISOString(),
    },
  ];
  const tabs = [tab(), tab()];
  for (const { root } of tabs) {
    env.current = { userId: 'u1', api: {}, poller: createPoller() };
    await act(async () =>
      root.render(
        <ToastProvider closeLabel="Dismiss">
          <AlertPopups />
        </ToastProvider>,
      ),
    );
  }
  await act(async () => {
    await vi.waitFor(() => expect(sounds).toHaveLength(1));
  });
  const shown = tabs.map(({ host }) => host.querySelectorAll('[data-slot="toast"]').length);
  expect(shown.reduce((a, b) => a + b, 0)).toBe(1);
  expect(document.body.textContent).toContain('BTC-PERP crossed above 53576 (mark 53590)');
  expect(document.body.textContent).not.toContain('02:04:01 UTC');
  expect(sounds).toEqual(['880,1175,880']);
});

it('signed out, it asks for nothing and shows nothing', async () => {
  env.current = { userId: null, api: {}, poller: createPoller() };
  const { host, root } = tab();
  await act(async () =>
    root.render(
      <ToastProvider closeLabel="Dismiss">
        <AlertPopups />
      </ToastProvider>,
    ),
  );
  expect(host.querySelectorAll('[data-slot="toast"]')).toHaveLength(0);
  expect(sounds).toEqual([]);
});
