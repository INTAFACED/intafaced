// @vitest-environment happy-dom
import { blotter, host, perps, render, tabTo } from '../testing/desk-render.test-util';
import { DESK_LAYOUTS_NAMESPACE } from '@intafaced/contracts/desk-layouts-preferences';
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSession } from '../../../../features/session/session';
import { firstLayouts } from '../layouts';
import { OPEN_WAIT_MS } from '../layouts-book';

// The harness answers every `useSession` with this one object.
const session = useSession();
const on = (symbol: string) => ({ symbol, venue: 'hyperliquid', kind: 'perpetual' as const });
const NAMES = {
  trade: 'Trade',
  'chart-focus': 'Chart focus',
  'two-charts': 'Two charts',
  scanner: 'Scanner',
  pnl: 'P&L',
  options: 'Options',
};

beforeEach(() => void vi.useFakeTimers({ now: new Date('2026-12-04T09:00:00Z') }));
afterEach(() => {
  Object.assign(session, { userId: null });
  Reflect.deleteProperty(session.api, 'call');
  vi.useRealTimers();
});

it("the account's layouts landing after the desk opened keep the tab the person pressed (#13226)", async () => {
  const { layouts } = firstLayouts(NAMES, { desk: on('BTC-PERP'), other: on('ETH-PERP') });
  const kept = layouts.map((one) => ({ ...one, id: `${one.id}-kept`, savedAt: '2026-12-01T00:00:00.000Z' }));
  const value = { layouts: [], active: null, deleted: [], perps: { layouts: kept, active: 'trade-kept' } };
  let answer = () => {};
  const call = (_record: unknown, input: { namespace?: string }) =>
    new Promise((resolve) => {
      if (input.namespace === DESK_LAYOUTS_NAMESPACE)
        answer = () => resolve({ ok: true, data: { namespace: DESK_LAYOUTS_NAMESPACE, version: 1, value } });
    });
  Object.assign(session, { userId: 'u-1' });
  Object.assign(session.api, { call });
  render(perps());
  await act(() => vi.advanceTimersByTimeAsync(OPEN_WAIT_MS));
  tabTo('Open orders');
  const orders = () => blotter().querySelector('[data-testid="venue-open-orders"]');
  expect(orders()).not.toBeNull();

  answer();
  await act(() => vi.advanceTimersByTimeAsync(100));
  expect(host.querySelector('[data-testid="perps-layout-trade-kept"]')).not.toBeNull();
  expect(orders()).not.toBeNull();
});
