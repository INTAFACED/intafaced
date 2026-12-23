// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NOTIFY_ALERTS, NOTIFY_SET_ALERT_ACTIVE } from '@intafaced/contracts/notify-notify-procedures';
import { ToastProvider } from '@intafaced/ui/lit';
import { deskAskWaiting, takeDeskAsk } from '../../../../shared/desk-ask';
import { TestSessionProvider } from '../../../session';
import type { PriceAlert } from '../../../notifications';
import { WaitingOrders } from './WaitingOrders';
import { behindSince, decidesAt, shownWaits, type WaitRow } from './wait-rows';
import { useWaitInAddress } from './waits';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOW = Date.parse('2026-12-23T10:20:00.000Z');
const OWNER = '0x1111111111111111111111111111111111111111';
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
const SENTENCE = 'if btc closes the hour below 44k, close half';
const row = (id: string, over: Partial<PriceAlert> = {}, wait: Partial<WaitRow['wait']> = {}): WaitRow => ({
  id,
  userId: 'u1',
  kind: 'price',
  marketId: 'BTC-PERP',
  market: { kind: 'venue', symbol: 'BTC-PERP' },
  direction: 'below',
  targetPrice: '44000',
  status: 'active',
  createdAt: at(-30),
  updatedAt: at(-30),
  firedAt: null,
  checkedAt: at(-0.1),
  expiresAt: at(60 * 24 * 3),
  ...over,
  wait: {
    sentence: SENTENCE,
    frame: '1h',
    plan: { do: 'close', symbol: 'BTC-PERP', side: 'long', percent: 50 },
    owner: OWNER,
    held: '0.25',
    ...wait,
  },
});
const fired = { price: '43900', at: at(-1), late: null };

const asked: [string | undefined, unknown][] = [];
const server = { items: [] as PriceAlert[], refuses: 0 };
const api = {
  call: async (record: { path?: string }, input: unknown) => {
    if (record.path === NOTIFY_ALERTS.path) {
      if (server.refuses-- > 0) return { ok: false, reason: 'unreachable', message: 'No answer.' };
      return { ok: true, data: { items: server.items } };
    }
    asked.push([record.path, input]);
    return { ok: true, data: server.items[0] };
  },
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  takeDeskAsk();
  asked.length = 0;
  server.refuses = 0;
  vi.useRealTimers();
});

let person = 0;
function Desk({ owner }: { owner: string }) {
  useWaitInAddress(owner);
  return <WaitingOrders owner={owner} />;
}
async function show(items: PriceAlert[], owner = OWNER, session: { userId?: null; restoring?: boolean } = {}) {
  server.items = items;
  person += 1;
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ api, userId: `u${person}`, ...session }}>
        <ToastProvider closeLabel="Dismiss">
          <Desk owner={owner} />
        </ToastProvider>
      </TestSessionProvider>,
    ),
  );
}
const drawn = () => act(async () => await vi.waitFor(() => expect(host.querySelector('[data-testid="waiting-order"]')).not.toBeNull()));
const press = (name: string) =>
  act(async () => [...host.querySelectorAll('button')].find((key) => key.getAttribute('aria-label') === name)!.click());

// Catches: a waiting order missing from the list or shown without its sentence, its end or its stop, and an answered one still asking.
it('lists each waiting order with its sentence, its end and its stop', async () => {
  await show([row('w1'), row('done', {}, { fired, answer: 'opened' }), { ...row('plain'), wait: undefined }]);
  await drawn();
  const rows = [...host.querySelectorAll('[data-testid="waiting-order"]')];
  expect(rows).toHaveLength(1);
  expect(rows[0]!.textContent).toContain(SENTENCE);
  expect(rows[0]!.textContent).toMatch(/Decides: .+ · Ends: .+ · Asks you, sends nothing by itself/);
  await press(`Stop: ${SENTENCE}`);
  expect(asked).toEqual([[NOTIFY_SET_ALERT_ACTIVE.path, { id: 'w1', active: false }]]);
});

// Catches: an order sent, or answered for the person, because the message was opened.
it('opens the review from the address once, and only fills it in', async () => {
  window.history.replaceState(null, '', '/trade/futures?symbol=BTC-PERP&wait=w1');
  await show([row('w1', { status: 'fired' }, { fired })]);
  await act(async () => await vi.waitFor(() => expect(deskAskWaiting()).not.toBeNull()));
  expect(takeDeskAsk()).toEqual({ kind: 'close', symbol: 'BTC-PERP', side: 'long', percent: 50, wait: 'w1' });
  expect(asked).toEqual([]);
  expect(window.location.search).toBe('?symbol=BTC-PERP');
});

const toast = () => host.querySelector('[data-slot="toast"]')?.textContent;

// Catches: a message whose order is lost because the desk opened before the person's session was back, or while a read failed.
it('keeps the order in the address until it was read, however slow the start', async () => {
  window.history.replaceState(null, '', '/trade/futures?symbol=BTC-PERP&wait=w1');
  const items = [row('w1', { status: 'fired' }, { fired })];
  await show(items, OWNER, { userId: null, restoring: true });
  expect(window.location.search).toContain('wait=w1');
  expect(toast()).toBeUndefined();
  server.refuses = 2;
  await show(items);
  await act(async () => await vi.waitFor(() => expect(toast()).toContain('We keep trying')));
  expect(window.location.search).toContain('wait=w1');
  await act(async () => await vi.waitFor(() => expect(deskAskWaiting()).not.toBeNull(), { timeout: 8_000 }));
  expect(deskAskWaiting()?.wait).toBe('w1');
  expect(asked).toEqual([]);
  expect(window.location.search).toBe('?symbol=BTC-PERP');
}, 15_000);

it('asks a person who is signed out to sign in, and keeps the order for then', async () => {
  window.history.replaceState(null, '', '/trade/futures?symbol=BTC-PERP&wait=w1');
  await show([row('w1', { status: 'fired' }, { fired })], OWNER, { userId: null, restoring: false });
  await act(async () => await vi.waitFor(() => expect(toast()).toContain('Sign in')));
  expect(window.location.search).toContain('wait=w1');
  expect(deskAskWaiting()).toBeNull();
});

// Catches: a plan for one trading account prepared on another, one prepared before anything happened, or a trade without the stop it was
// agreed with.
it.each([
  [
    'another trading account',
    row('w1', { status: 'fired' }, { fired }),
    '0x2222222222222222222222222222222222222222',
    'another trading account',
  ],
  ['nothing happened yet', row('w1'), OWNER, 'its moment has not come'],
  [
    'its own stop, which this ticket would lose',
    row(
      'w1',
      { status: 'fired' },
      { fired, held: null, plan: { do: 'order', symbol: 'BTC-PERP', side: 'buy', value: '500', stop: '43120' } },
    ),
    OWNER,
    'has its own stop',
  ],
])('%s: prepares nothing and says why', async (_, item, owner, words) => {
  window.history.replaceState(null, '', '/trade/futures?symbol=BTC-PERP&wait=w1');
  await show([item], owner);
  await act(async () => await vi.waitFor(() => expect(host.querySelector('[data-slot="toast"]')?.textContent).toContain(words)));
  expect(deskAskWaiting()).toBeNull();
  expect(asked).toEqual([]);
});

// Catches: a list that promises a close after the end, or that stays quiet while nobody is watching.
it('says when it decides, and since when nobody could look', () => {
  expect(decidesAt(row('a'), NOW)).toBe(Date.parse('2026-12-23T11:00:00.000Z'));
  expect(decidesAt(row('a', { expiresAt: at(30) }), NOW)).toBeNull();
  expect(decidesAt(row('a', {}, { frame: null }), NOW)).toBeNull();
  expect(behindSince(row('a', { checkedAt: at(-10) }), NOW)).toBeNull();
  expect(behindSince(row('a', { checkedAt: at(-25) }), NOW)).toBe(at(-25));
  expect(behindSince(row('a', { checkedAt: at(-3) }, { frame: null }), NOW)).toBe(at(-3));
  expect(
    shownWaits([row('old', {}, { fired: { ...fired, at: at(-60 * 25) } }), row('off', { status: 'stopped' }), row('on')], NOW).map(
      ({ state }) => state,
    ),
  ).toEqual(['waiting', 'stopped']);
});
