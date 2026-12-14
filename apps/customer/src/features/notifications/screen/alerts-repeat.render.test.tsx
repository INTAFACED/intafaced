// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TestResourceProvider, type ResourceOverride } from '../../../shared/resource';
import { TestSessionProvider } from '../../session';
import AlertsPage from './AlertsPage';

const reads = {
  items: [] as unknown[],
  burst: null as null | { windowMinutes: number; maxTriggers: number },
  maxConditions: null as null | number,
  quotaStatus: 'ready' as 'ready' | 'loading' | 'failed',
};
const LISTED_MARKETS = [
  { id: 'm1', symbol: 'BTC/USDT', base: 'BTC', quote: 'USDT', spot: true, paper: false, orderable: true, precision: { price: '0.01' } },
];
const TRIGGERS_PAGE = {
  retentionDays: 7,
  items: [
    {
      alertId: '11111111-1111-4111-8111-111111111111',
      seq: 1,
      marketId: 'm1',
      condition: 'crossing',
      targetPrice: '100',
      markPrice: '101',
      firedAt: '2026-10-20T10:00:00.000Z',
      notificationId: null,
    },
    {
      alertId: '11111111-1111-4111-8111-111111111111',
      seq: 2,
      marketId: 'm1',
      condition: 'crossing',
      targetPrice: '100',
      markPrice: '99',
      firedAt: '2026-10-20T11:00:00.000Z',
      notificationId: null,
    },
  ],
};
const reload = () => undefined;
const MARKETS_RES = { resource: { status: 'ready' as const, data: LISTED_MARKETS }, reload };
const TRIGGERS_RES = { resource: { status: 'ready' as const, data: TRIGGERS_PAGE }, reload };
const LOADING_RES = { resource: { status: 'loading' as const }, reload };
const FAILED_RES = {
  resource: { status: 'failed' as const, failure: { ok: false as const, reason: 'unreachable' as const, message: 'failed' } },
  reload,
};
let lastAlertsKey = '';
let lastAlertsRes: unknown = LOADING_RES;
let lastQuotaKey = '';
let lastQuotaRes: unknown = LOADING_RES;
const resourceOverride: ResourceOverride = ((_load: unknown, key: string) => {
  if (key.startsWith('notify-alert-markets:')) return MARKETS_RES;
  if (key.startsWith('notify-alerts:')) {
    const sig = JSON.stringify(reads.items);
    if (sig !== lastAlertsKey) {
      lastAlertsKey = sig;
      lastAlertsRes = {
        resource: { status: 'ready', data: { items: reads.items, evaluation: { markSource: 'live', canFire: true, code: null } } },
        reload,
      };
    }
    return lastAlertsRes;
  }
  if (key.startsWith('notify-alert-triggers:')) return TRIGGERS_RES;
  if (key.startsWith('notify-alert-quota:')) {
    if (reads.quotaStatus === 'ready') {
      const sig = JSON.stringify([reads.burst, reads.maxConditions]);
      if (sig !== lastQuotaKey) {
        lastQuotaKey = sig;
        lastQuotaRes = {
          resource: { status: 'ready', data: { kind: 'price', used: 0, max: 10, burst: reads.burst, maxConditions: reads.maxConditions } },
          reload,
        };
      }
      return lastQuotaRes;
    }
    if (reads.quotaStatus === 'failed') return FAILED_RES;
    return LOADING_RES;
  }
  return LOADING_RES;
}) as ResourceOverride;

let host: HTMLDivElement, root: Root;
const row = (patch: Record<string, unknown> = {}) => ({
  id: '11111111-1111-4111-8111-111111111111',
  userId: 'u1',
  marketId: 'm1',
  kind: 'price',
  direction: 'above',
  condition: 'crossing',
  targetPrice: '100',
  status: 'active',
  firedAt: null,
  createdAt: '2026-10-17T08:00:00.000Z',
  ...patch,
});

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', async () => new Response('{}', { status: 401 }));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const mount = () =>
  act(async () =>
    root.render(
      <TestSessionProvider value={{ mode: 'Personal', userId: 'u1' }}>
        <TestResourceProvider value={resourceOverride}>
          <AlertsPage />
        </TestResourceProvider>
      </TestSessionProvider>,
    ),
  );

describe('repeating alerts on the page', () => {
  it('offers repeating only for a crossing condition', async () => {
    reads.items = [];
    await mount();
    const select = Array.from(host.querySelectorAll('select')).find((s) => Array.from(s.options).some((o) => o.value === 'crossing_up'))!;
    const pick = async (value: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
    expect(host.querySelector('[data-testid="alerts-repeat"]')).toBeNull();
    await pick('crossing_up');
    expect(host.querySelector('[data-testid="alerts-repeat"]')).not.toBeNull();
    await pick('less_than');
    expect(host.querySelector('[data-testid="alerts-repeat"]')).toBeNull();
  });
  it('says how often a repeating alert has triggered, and a one-shot alert says nothing of it', async () => {
    reads.items = [
      row({ frequency: 'every_crossing', fireCount: 2, lastFiredAt: '2026-10-20T11:00:00.000Z' }),
      row({ id: '22222222-2222-4222-8222-222222222222' }),
    ];
    await mount();
    const repeats = host.querySelectorAll('[data-testid="alert-repeats"]');
    expect(repeats).toHaveLength(1);
    expect(repeats[0]!.textContent).toContain('Triggered so far: 2');
  });
  it('lists each trigger of a repeating alert as its own row', async () => {
    reads.items = [row({ frequency: 'every_crossing', fireCount: 2 })];
    await mount();
    expect(host.querySelectorAll('[data-testid="alert-trigger"]')).toHaveLength(2);
  });
});

describe('a stop the platform made, and a modified time', () => {
  beforeEach(() => {
    reads.burst = null;
  });
  it('says why the platform stopped an alert, and says nothing of a pause the person made', async () => {
    reads.items = [
      row({ status: 'stopped', stopReason: 'burst' }),
      row({ id: '22222222-2222-4222-8222-222222222222', status: 'stopped', stopReason: null }),
    ];
    await mount();
    const reasons = host.querySelectorAll('[data-testid="alert-stop-reason"]');
    expect(reasons).toHaveLength(1);
    expect(reasons[0]!.textContent).toBe('Stopped because it triggered too often. Resume it to watch again.');
  });
  it('the quota banner names the owner\u2019s burst rule as it is now, and nothing while it is unset', async () => {
    reads.items = [];
    reads.burst = { windowMinutes: 10, maxTriggers: 5 };
    await mount();
    expect(host.querySelector('[data-testid="alerts-quota"]')!.textContent).toContain(
      'An alert that triggers more than 5 times in 10 minutes is stopped.',
    );
    reads.burst = null;
    await mount();
    expect(host.querySelector('[data-testid="alerts-quota"]')!.textContent).not.toContain('is stopped');
  });
});

describe('the price an alert watches, other alert kinds, and the condition cap', () => {
  const selectBy = (option: string) =>
    Array.from(host.querySelectorAll('select')).find((s) => Array.from(s.options).some((o) => o.value === option))!;
  const choose = async (select: HTMLSelectElement, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, value);
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
  const button = (text: string) => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement;
  beforeEach(() => {
    reads.maxConditions = null;
    reads.quotaStatus = 'ready';
  });
  it('offers the mark, the bid, the ask and the last trade, and a row names a source other than the mark', async () => {
    reads.items = [row({ name: 'on the bid', source: 'bid' }), row({ id: '22222222-2222-4222-8222-222222222222', name: 'on the mark' })];
    await mount();
    expect(Array.from(selectBy('bid').options).map((o) => o.textContent)).toEqual([
      'Mid price (the last trade when one side of the book is empty)',
      'Best bid',
      'Best ask',
      'Last trade',
    ]);
    const body = (name: string) =>
      Array.from(host.querySelectorAll('[data-testid="alert-row"]'))
        .find((r) => r.querySelector('[data-testid="nf-title"]')?.textContent === name)!
        .querySelector('[data-testid="nf-body"]')!.textContent;
    expect(body('on the bid')).toContain('· Best bid');
    expect(body('on the mark')).not.toContain('·');
  });
  it('an indicator alert is listed but refused in words, and nothing goes to review', async () => {
    reads.items = [];
    await mount();
    await choose(selectBy('indicator'), 'indicator');
    expect(host.querySelector('[data-testid="alerts-kind-refused"]')!.textContent).toContain('Indicator alerts are not offered');
    expect(button('Review alert').disabled).toBe(true);
    expect(selectBy('bid').disabled).toBe(true);
    expect(button('Add a condition').disabled).toBe(true);
    await choose(selectBy('indicator'), 'price');
    expect(selectBy('bid').disabled).toBe(false);
    expect(host.querySelector('[data-testid="alerts-kind-refused"]')).toBeNull();
  });
  it('stops adding conditions at the owner\u2019s cap, and says so', async () => {
    reads.items = [];
    reads.maxConditions = 2;
    await mount();
    expect(button('Add a condition').disabled).toBe(false);
    await act(async () => button('Add a condition').click());
    expect(button('Add a condition').disabled).toBe(true);
    expect(host.querySelector('[data-testid="alerts-extra-cap"]')!.textContent).toBe(
      'An alert holds at most 2 conditions, the first one included.',
    );
  });
  it('a blank condition limit refuses extra conditions up front, in words, instead of at save', async () => {
    reads.items = [];
    reads.maxConditions = null;
    await mount();
    expect(button('Add a condition').disabled).toBe(true);
    const note = host.querySelector('[data-testid="alerts-extra-cap"]')!;
    expect(note.getAttribute('data-cap')).toBe('unset');
    expect(note.textContent).toBe('Extra conditions are off: the most conditions one alert may hold is not set.');
  });
  it.each([
    ['loading', 'Reading how many conditions one alert may hold. Extra conditions are off while it loads.'],
    ['failed', 'How many conditions one alert may hold could not be read, so extra conditions are off. Reload to try again.'],
  ] as const)('while the condition limit is %s, no extra condition can be added, and the note says why', async (status, words) => {
    reads.items = [];
    reads.maxConditions = 5;
    reads.quotaStatus = status;
    await mount();
    expect(button('Add a condition').disabled).toBe(true);
    const note = host.querySelector('[data-testid="alerts-extra-cap"]')!;
    expect(note.getAttribute('data-cap')).toBe(status);
    expect(note.textContent).toBe(words);
  });
});
