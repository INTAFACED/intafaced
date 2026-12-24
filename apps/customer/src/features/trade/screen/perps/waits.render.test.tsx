// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTIFY_ALERTS, NOTIFY_ANSWER_WAIT } from '@intafaced/contracts/notify-notify-procedures';
import { VENUE_ACTION_SETTLE } from '@intafaced/contracts/trade-venue-action-procedures';
import { ToastProvider } from '@intafaced/ui/lit';
import { deskAskWaiting, takeDeskAsk } from '../../../../shared/desk-ask';
import { TestSessionProvider } from '../../../session';
import { WAITS_CHANGED, type PriceAlert } from '../../../notifications';
import { WaitingOrders } from './WaitingOrders';
import { type WaitRow } from './wait-rows';
import { useWaitInAddress, useWaitsFoundOut } from './waits';
import { TestVenueProvider } from '../../venue/venue.testkit';
import { waitTries, type WaitTry } from '../../../notifications';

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
const server = { items: [] as PriceAlert[], refuses: 0, says: 'passed' };
const api = {
  call: async (record: { path?: string }, input: unknown) => {
    if (record.path === NOTIFY_ALERTS.path) {
      if (server.refuses-- > 0) return { ok: false, reason: 'unreachable', message: 'No answer.' };
      return { ok: true, data: { items: server.items } };
    }
    if (record.path === VENUE_ACTION_SETTLE.path)
      return exchange.reads
        ? { ok: true, data: { state: exchange.settles, detail: null } }
        : { ok: false, reason: 'unreachable', message: 'No answer.' };
    asked.push([record.path, input]);
    return { ok: true, data: { alert: { ...server.items[0], wait: { ...server.items[0]!.wait, answer: server.says } } } };
  },
};

/** What the exchange shows of an order by its own name, and what our service says when it shows nothing. */
const exchange = {
  shows: null as { status: string; filled: string } | null,
  settles: 'waiting',
  reads: true,
  api: {
    orderByClientId: async () =>
      exchange.reads
        ? { ok: true, data: { asOf: at(0), value: exchange.shows } }
        : { ok: false, reason: 'unreachable', message: 'No answer.' },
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
  server.says = 'passed';
  Object.assign(exchange, { shows: null, settles: 'waiting', reads: true });
  localStorage.clear();
  vi.useRealTimers();
});

let person = 0;
function Desk({ owner }: { owner: string }) {
  useWaitInAddress(owner);
  useWaitsFoundOut(() => undefined);
  return <WaitingOrders owner={owner} />;
}
async function show(items: PriceAlert[], owner = OWNER, session: { userId?: null; restoring?: boolean } = {}) {
  server.items = items;
  person += 1;
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ api, userId: `u${person}`, ...session }}>
        <TestVenueProvider owner={owner} api={exchange.api}>
          <ToastProvider closeLabel="Dismiss">
            <Desk owner={owner} />
          </ToastProvider>
        </TestVenueProvider>
      </TestSessionProvider>,
    ),
  );
}

// Catches: an order sent, or answered for the person, because the message was opened.
it('opens the review from the address once, and only fills it in', async () => {
  window.history.replaceState(null, '', '/trade/futures?symbol=BTC-PERP&wait=w1');
  await show([row('w1', { status: 'fired' }, { fired })]);
  await act(async () => await vi.waitFor(() => expect(deskAskWaiting()).not.toBeNull()));
  expect(takeDeskAsk()).toEqual({ kind: 'close', symbol: 'BTC-PERP', side: 'long', percent: 50, held: '0.25', wait: 'w1' });
  expect(asked).toEqual([]);
  expect(window.location.search).toBe('?symbol=BTC-PERP');
});

// Catches: the review of an order that waited coming up in the middle of what the person types by then.
it('opens nothing once the person types somewhere else, and the order keeps waiting for its answer', async () => {
  window.history.replaceState(null, '', '/trade/futures?symbol=BTC-PERP&wait=w1');
  const items = [row('w1', { status: 'fired' }, { fired })];
  await show(items, OWNER, { userId: null, restoring: true });
  await act(async () => void document.body.dispatchEvent(new Event('input', { bubbles: true })));
  await show(items);
  await act(async () => await vi.waitFor(() => expect(window.location.search).toBe('?symbol=BTC-PERP')));
  expect(deskAskWaiting()).toBeNull();
  expect(asked).toEqual([]);
  expect(host.textContent).toContain(SENTENCE);
});

const toast = () => host.querySelector('[data-slot="toast"]')?.textContent;

// Catches: a message whose order is lost because the desk opened before the person's session was back, or while a read failed.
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

const pressIt = (name: string) => act(async () => host.querySelector<HTMLElement>(`button[aria-label="${name}: ${SENTENCE}"]`)!.click());
const ASKING = row('w1', { status: 'fired' }, { fired });

// Catches: a list half a minute old, in a second tab, that opens an order again which the first tab has sent.
it('reads the order again before it opens, and opens none that was answered elsewhere', async () => {
  await show([ASKING]);
  server.items = [row('w1', { status: 'fired' }, { fired, answer: 'opened' })];
  await pressIt('Review order');
  await act(async () => await vi.waitFor(() => expect(toast()).toContain('This order was answered before')));
  expect(deskAskWaiting()).toBeNull();
  window.history.replaceState(null, '', '/trade/futures?symbol=BTC-PERP&wait=w1');
  await show(server.items);
  await act(async () => await vi.waitFor(() => expect(window.location.search).toBe('?symbol=BTC-PERP')));
  expect(deskAskWaiting()).toBeNull();
  expect(asked).toEqual([]);
});

it('opens nothing while our service can’t be read, and opens it at the next press', async () => {
  await show([ASKING]);
  server.refuses = 1;
  await pressIt('Review order');
  await act(async () => await vi.waitFor(() => expect(toast()).toContain('nothing was opened')));
  expect(deskAskWaiting()).toBeNull();
  await pressIt('Review order');
  await act(async () => await vi.waitFor(() => expect(deskAskWaiting()?.wait).toBe('w1')));
});

it.each([
  ['passed', 'Taken off your list. Nothing was sent'],
  ['opened', 'This order was answered before'],
])('a clear no says what became of the order: %s', async (says, words) => {
  await show([ASKING]);
  server.says = says;
  await pressIt('Let it pass');
  await act(async () => await vi.waitFor(() => expect(toast()).toContain(words)));
  expect(asked).toEqual([[NOTIFY_ANSWER_WAIT.path, { id: 'w1', answer: 'passed' }]]);
});

// Catches: a press on No, or on Review order, that answers for the order below because the one above it left the list.
it('an order that goes while a finger is on the list keeps its place, and its keys say that they do nothing', async () => {
  const other = row('w2', { status: 'fired' }, { fired, sentence: 'if eth closes the hour below 2k, close half' });
  await show([ASKING, other]);
  const rows = () => [...host.querySelectorAll('li')].map((one) => [one.hasAttribute('data-gone'), one.querySelector('q')?.textContent]);
  await act(
    async () => void host.querySelector('li')!.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'touch' })),
  );
  server.items = [other];
  await act(async () => void window.dispatchEvent(new Event(WAITS_CHANGED)));
  await act(async () => await vi.waitFor(() => expect(host.querySelector('li[data-gone]')).not.toBeNull()));
  expect(rows()).toEqual([
    [true, SENTENCE],
    [false, other.wait.sentence],
  ]);
  const key = host.querySelector('li[data-gone] button')!;
  for (const type of ['pointerdown', 'click'])
    await act(async () => void key.dispatchEvent(new PointerEvent(type, { bubbles: true, detail: 1, pointerType: 'touch' })));
  expect(document.querySelector('[data-testid="list-press-refused"]')?.textContent).toBe(
    'This is no longer open, so this press did nothing.',
  );
  expect(asked).toEqual([]);
  expect(deskAskWaiting()).toBeNull();
  await act(async () => void host.querySelector('section')!.dispatchEvent(new PointerEvent('pointerout', { bubbles: true })));
  expect(rows()).toEqual([[false, other.wait.sentence]]);
});

// Catches: an order that ended with a change of exchange and still asks on the desk, where a no is announced and changes nothing.
it('doesn’t list an order that ended because we changed exchange, whether it had happened or not', async () => {
  const moved = at(-0.5);
  const over = [row('w1', { status: 'fired' }, { fired, moved }), row('w2', { status: 'expired' }, { moved })];
  await show([...over, row('w3', { status: 'fired' }, { fired })]);
  expect(host.querySelectorAll('[data-testid="waiting-order"]')).toHaveLength(1);
});

describe('an order that left here, or was asked for, on a connection that broke', () => {
  const TAKEN = row('w1', { status: 'fired' }, { fired, answer: 'opened', by: 'try-1' });
  const proof = { owner: OWNER, name: 'TEST-order', proof: { by: 'order', id: '0xabc', key: 'TEST-order' } };
  const kept = (one: Partial<WaitTry>) =>
    waitTries(`u${person + 1}`).put({ id: 'w1', by: 'try-1', at: NOW - 61_000, is: 'unsent', told: false, proof: null, ...one });
  const state = () => host.querySelector('[data-testid="waiting-order"]')?.getAttribute('data-state') ?? null;

  // Catches: an order gone from the list although nothing was sent, because our service counts it as taken by a try whose answer got lost.
  it('stays on the list after a reload, asks, and can be opened or passed, when nothing of it went out', async () => {
    kept({});
    await show([TAKEN]);
    expect(state()).toBe('asks');
    await act(
      async () => await vi.waitFor(() => expect(asked).toEqual([[NOTIFY_ANSWER_WAIT.path, { id: 'w1', answer: 'not_sent', by: 'try-1' }]])),
    );
    await pressIt('Review order');
    await act(async () => await vi.waitFor(() => expect(deskAskWaiting()?.wait).toBe('w1')));
    await pressIt('Let it pass');
    await act(async () => await vi.waitFor(() => expect(toast()).toContain('Taken off your list')));
    expect(asked.at(-1)).toEqual([NOTIFY_ANSWER_WAIT.path, { id: 'w1', answer: 'passed' }]);
  });

  // Catches: an order that may have gone out shown as gone, or as asking.
  it.each([
    ['arrived', { shows: { status: 'filled', filled: '1' } }, 'did go out', null],
    ['never arrived', { settles: 'never_sent' }, 'never went out, so nothing was sent. It asks you again', 'asks'],
  ])('says that it can’t know, and finds out by itself once the connection is back: it %s', async (_name, truth, words, after) => {
    exchange.reads = false;
    kept({ is: 'lost', proof });
    await show([TAKEN]);
    expect(state()).toBe('unsure');
    expect(host.textContent).toContain('it may have gone out. We are finding out');
    expect(host.querySelectorAll('[data-testid="waiting-order"] button')).toHaveLength(0);
    expect(toast()).toBeUndefined();
    Object.assign(exchange, { reads: true, ...truth });
    await act(async () => void window.dispatchEvent(new Event('online')));
    await act(async () => await vi.waitFor(() => expect(toast()).toContain(words)));
    expect(toast()).toContain(SENTENCE);
    expect(state()).toBe(after);
    expect(asked).toEqual(after === null ? [] : [[NOTIFY_ANSWER_WAIT.path, { id: 'w1', answer: 'not_sent', by: 'try-1' }]]);
  });

  // Catches: good news that stays over the chart until somebody closes it, or a warning that leaves before it was read.
  it.each([
    ['good news leaves by itself', { shows: { status: 'filled', filled: '1' } }, 'did go out', false],
    ['one that never went out stays', { settles: 'never_sent' }, 'never went out', true],
  ])('%s', async (_name, truth, words, stays) => {
    vi.useFakeTimers({ now: NOW });
    const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    Object.assign(exchange, truth);
    kept({ is: 'lost', proof });
    await show([TAKEN]);
    await pass(1_000);
    expect(toast()).toContain(words);
    await pass(60_000);
    expect(toast()?.includes(words) ?? false).toBe(stays);
  });

  it('says so and opens nothing while it isn’t known whether it went out', async () => {
    exchange.reads = false;
    window.history.replaceState(null, '', '/trade/futures?symbol=BTC-PERP&wait=w1');
    kept({ is: 'lost', proof });
    await show([TAKEN]);
    await act(async () => await vi.waitFor(() => expect(toast()).toContain('This order may have gone out already')));
    expect(deskAskWaiting()).toBeNull();
  });
});
