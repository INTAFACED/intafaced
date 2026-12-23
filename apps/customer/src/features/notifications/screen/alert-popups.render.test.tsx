// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi, beforeEach } from 'vitest';
import { ToastProvider } from '@intafaced/ui/lit';
import { NOTIFY_LIST } from '@intafaced/contracts/notify-notify-procedures';
import { createPoller, setDefaultPoller } from '../../../data/poll';
import { savePreferences } from '../../../shared/preferences';
import { TestSessionProvider } from '../../session';

const TEST_NOW_MS = Date.parse('2026-12-13T00:00:00.000Z');
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(TEST_NOW_MS);
});
afterEach(() => {
  vi.useRealTimers();
});

const sounds = vi.hoisted(() => [] as string[]);
const fired = { items: [] as unknown[] };
const asked: [string | undefined, unknown][] = [];
vi.mock('../../../shared/tone', async (original) => ({
  ...(await original<typeof import('../../../shared/tone')>()),
  playTone: async (notes: readonly number[]) => void sounds.push(notes.join(',')),
}));
const api = {
  call: async (record: { path?: string }, input: unknown) => {
    if (record.path === NOTIFY_LIST.path) return { ok: true, data: { items: fired.items, nextCursor: null } };
    asked.push([record.path, input]);
    return { ok: false, reason: 'unreachable' };
  },
  rest: () => new Promise(() => undefined),
};

import { AlertPopups } from './AlertPopups';
import { WAITS_CHANGED } from './notify-api';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const roots: Root[] = [];
afterEach(() => {
  act(() => roots.forEach((root) => root.unmount()));
  roots.length = 0;
  setDefaultPoller(null);
  document.body.innerHTML = '';
  localStorage.clear();
  Reflect.deleteProperty(document, 'visibilityState');
  sounds.length = 0;
  asked.length = 0;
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
      params: { targetPrice: '53576', markPrice: '53590', firedAt: '2026-12-04 02:04:01 UTC' },
      href: '/markets/BTC-PERP',
      severity: 'action',
      readAt: null,
      createdAt: new Date(TEST_NOW_MS).toISOString(),
    },
  ];
  const tabs = [tab(), tab()];
  for (const { root } of tabs) {
    setDefaultPoller(createPoller());
    await act(async () =>
      root.render(
        <TestSessionProvider value={{ userId: 'u1', api }}>
          <ToastProvider closeLabel="Dismiss">
            <AlertPopups />
          </ToastProvider>
        </TestSessionProvider>,
      ),
    );
  }
  await act(async () => {
    await vi.waitFor(() => expect(sounds).toHaveLength(1));
  });
  const shown = tabs.map(({ host }) => host.querySelectorAll('[data-slot="toast"]').length);
  expect(shown.reduce((a, b) => a + b, 0)).toBe(1);
  expect(document.body.textContent).toContain('BTC-PERP crossed above 53,576 (mark 53,590)');
  expect(document.body.textContent).not.toContain('02:04:01 UTC');
  expect(sounds).toEqual(['880,1175,880']);
});

it('signed out, it asks for nothing and shows nothing', async () => {
  setDefaultPoller(createPoller());
  const { host, root } = tab();
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId: null, api }}>
        <ToastProvider closeLabel="Dismiss">
          <AlertPopups />
        </ToastProvider>
      </TestSessionProvider>,
    ),
  );
  expect(host.querySelectorAll('[data-slot="toast"]')).toHaveLength(0);
  expect(sounds).toEqual([]);
});

const FIRED_AT = '2026-12-04 02:04:01 UTC';
const notice = (id: string, market: string, minutesAgo: number) => ({
  id,
  userId: 'u1',
  kind: 'alert.price.crossed',
  titleKey: 'notify.alert.price.crossed.title',
  bodyKey: 'notify.alert.price.fired.body',
  title: 'Price alert',
  body: `${market} crossed above 100 (mark 101).`,
  params: { firedAt: FIRED_AT },
  href: null,
  severity: 'action',
  readAt: null,
  createdAt: new Date(TEST_NOW_MS - minutesAgo * 60_000).toISOString(),
});
const open = async () => {
  const one = tab();
  setDefaultPoller(createPoller());
  await act(async () =>
    one.root.render(
      <TestSessionProvider value={{ userId: 'u1', api }}>
        <ToastProvider closeLabel="Dismiss">
          <AlertPopups />
        </ToastProvider>
      </TestSessionProvider>,
    ),
  );
  await act(async () => await vi.waitFor(() => expect(localStorage.getItem('intafaced:alert-popups-looked:u1')).not.toBeNull()));
  return one.host;
};
const looked = (minutesAgo: number) =>
  localStorage.setItem(
    'intafaced:alert-popups-looked:u1',
    JSON.stringify({ at: TEST_NOW_MS - minutesAgo * 60_000, onScreenAt: TEST_NOW_MS - minutesAgo * 60_000 }),
  );

// Catches: ten notices at once after a break, or an old alert told a second time; every notice in the list is valid.
it('after the tab was asleep, says once which alerts fired while the person was away, and none from before that', async () => {
  looked(90);
  fired.items = [notice('a', 'ETH-PERP', 20), notice('b', 'BTC-PERP', 60), notice('c', 'SOL-PERP', 100)];
  const host = await open();
  await act(async () => await vi.waitFor(() => expect(host.querySelectorAll('[data-slot="toast"]')).toHaveLength(1)));
  expect(host.querySelector('[data-part="title"]')!.textContent).toBe('2 alerts fired while you were away');
  expect(host.querySelector('[data-part="body"]')!.textContent).toBe(
    'BTC-PERP crossed above 100 (mark 101). ETH-PERP crossed above 100 (mark 101).',
  );
  expect(sounds).toHaveLength(1);
});

// Catches: a hidden tab that stays silent, or that spends its notice where nobody sees it.
it('with the tab hidden, an alert still sounds, and its words wait on the desk until the person is back', async () => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(TEST_NOW_MS);
  fired.items = [];
  const one = tab();
  setDefaultPoller(createPoller());
  await act(async () =>
    one.root.render(
      <TestSessionProvider value={{ userId: 'u1', api }}>
        <ToastProvider closeLabel="Dismiss">
          <AlertPopups />
        </ToastProvider>
      </TestSessionProvider>,
    ),
  );
  fired.items = [notice('away', 'BTC-PERP', 0)];
  await act(async () => await vi.advanceTimersByTimeAsync(20_000));
  expect(sounds).toHaveLength(1);
  expect(one.host.querySelectorAll('[data-slot="toast"]')).toHaveLength(0);
  Reflect.deleteProperty(document, 'visibilityState');
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
  expect(one.host.querySelector('[data-slot="toast"]')!.textContent).toContain('An alert fired while you were away');
});

// Catches: the default chime played over the trader's choice, or a sound after they chose none.
it('plays the sound the person chose, and none when they chose none', async () => {
  savePreferences({ alertSound: 'low' });
  fired.items = [notice('low', 'BTC-PERP', 0)];
  await open();
  await act(async () => await vi.waitFor(() => expect(sounds).toEqual(['392,294,392,294'])));
  savePreferences({ alertSound: 'off' });
  fired.items = [notice('off', 'BTC-PERP', 0)];
  const host = await open();
  await act(async () => await vi.waitFor(() => expect(host.querySelectorAll('[data-slot="toast"]')).toHaveLength(1)));
  expect(sounds.at(-1)).toBe('');
  savePreferences({ alertSound: 'chime' });
});

const WAIT_ID = '0b8f6a5e-5d0b-4c57-9f5d-1f1d6a4d2c11';
const question = (id: string, standing: string, minutesAgo: number) => ({
  ...notice(id, 'BTC-PERP', minutesAgo),
  kind: 'trade.wait.ready',
  title: 'Your order is ready to review',
  body: 'BTC closed the hour at 43900.',
  params: { waitId: WAIT_ID, standing },
  href: `/trade/futures?symbol=BTC-PERP&wait=${WAIT_ID}`,
});
const press = (host: HTMLElement, name: string) =>
  act(async () =>
    [...host.querySelectorAll<HTMLButtonElement>('[data-slot="toast"] button')].find((key) => key.textContent === name)!.click(),
  );

// Catches: an order that waited and happened hours ago said as an old alert or not at all, and a press that answers for the person.
it('an order whose moment came asks with two keys, and only the person answers', async () => {
  looked(1);
  fired.items = [question('q1', 'ready', 300)];
  const host = await open();
  await act(async () => await vi.waitFor(() => expect(host.querySelectorAll('[data-slot="toast"]')).toHaveLength(1)));
  expect(asked).toEqual([]);
  await press(host, 'Review order');
  expect(window.location.pathname + window.location.search).toBe(`/trade/futures?symbol=BTC-PERP&wait=${WAIT_ID}`);
  expect(asked.map(([path]) => path)).toEqual(['notify.markRead']);

  asked.length = 0;
  fired.items = [question('q2', 'smaller', 0)];
  const second = await open();
  await act(async () => await vi.waitFor(() => expect(second.querySelectorAll('[data-slot="toast"]')).toHaveLength(1)));
  await press(second, 'Let it pass');
  expect(asked).toContainEqual(['notify.answerWait', { id: WAIT_ID, answer: 'passed' }]);

  fired.items = [question('q3', 'gone', 0)];
  const third = await open();
  await act(async () => await vi.waitFor(() => expect(third.querySelectorAll('[data-slot="toast"]')).toHaveLength(1)));
  expect(third.textContent).not.toContain('Review order');
});

// Catches: a question that keeps asking over the review it already opened, or that comes back after it was answered.
it('stops asking once the order is answered elsewhere on the page', async () => {
  looked(1);
  fired.items = [question('q4', 'ready', 0)];
  const host = await open();
  const toasts = () => host.querySelectorAll('[data-slot="toast"]');
  await act(async () => await vi.waitFor(() => expect(toasts()).toHaveLength(1)));
  await act(async () => void window.dispatchEvent(new CustomEvent(WAITS_CHANGED, { detail: WAIT_ID })));
  expect(toasts()).toHaveLength(0);
  expect(asked).toEqual([['notify.markRead', { ids: ['q4'] }]]);
});
