// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
const reads = vi.hoisted(() => ({
  items: [] as unknown[],
  burst: null as null | { windowMinutes: number; maxTriggers: number },
  maxConditions: null as null | number,
  quotaStatus: 'ready' as 'ready' | 'loading' | 'failed',
}));
vi.mock('./use-alerts', () => ({
  useAlerts: () => ({
    state: { status: 'ready', items: reads.items, evaluation: { markSource: 'live', canFire: true, code: null } },
    reload: () => undefined,
  }),
  useAlertMarkets: () => ({
    status: 'ready',
    markets: [{ id: 'm1', symbol: 'BTC/USDT', label: 'BTC/USDT', quote: 'USDT', tickSize: '0.01' }],
    tradable: [{ id: 'm1', symbol: 'BTC/USDT', label: 'BTC/USDT', quote: 'USDT', tickSize: '0.01' }],
  }),
}));
vi.mock('./use-triggers', () => ({
  useTriggers: () => ({
    state: {
      status: 'ready',
      page: {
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
      },
    },
    reload: () => undefined,
  }),
}));
vi.mock('./use-quota', () => ({
  useAlertQuota: () => ({
    state:
      reads.quotaStatus === 'ready'
        ? { status: 'ready', quota: { kind: 'price', used: 0, max: 10, burst: reads.burst, maxConditions: reads.maxConditions } }
        : { status: reads.quotaStatus },
    reload: () => undefined,
  }),
}));
vi.mock('../../features/session/session', async (original) => {
  const real = await original<typeof import('../../features/session/session')>();
  return { ...real, useSession: () => ({ ...real.useSession(), mode: 'Personal', userId: 'u1' }) };
});

import { SessionProvider } from '../../features/session/session';
import AlertsPage from './AlertsPage';

let host: HTMLDivElement, root: Root;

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
      <SessionProvider>
        <AlertsPage />
      </SessionProvider>,
    ),
  );

describe('a stop the platform made, and a modified time', () => {
  beforeEach(() => {
    reads.burst = null;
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
  const button = (text: string) => Array.from(host.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement;
  beforeEach(() => {
    reads.maxConditions = null;
    reads.quotaStatus = 'ready';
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
