// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import { TestSessionProvider } from '../../../session';
import { PositionLast } from './position-last';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LOADING = { status: 'loading' as const };
const reads = { tickers: LOADING as unknown, tape: [] as Array<{ price: string }> | null };
const testPoller: Poller = {
  source: ((key: string) => ({
    subscribe: () => () => undefined,
    getSnapshot: () => (key === 'venue-tickers' ? reads.tickers : LOADING),
  })) as Poller['source'],
  refresh: () => undefined,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
const sessionApi = { rest: () => new Promise(() => undefined) };
vi.mock('../../venue/live-reads', async (original) => ({
  ...(await original<typeof import('../../venue/live-reads')>()),
  useVenueTape: () => ({ data: reads.tape ? { asOf: '2026-12-07T00:00:00Z', value: reads.tape } : null, failure: null, reload: vi.fn() }),
}));

const ticker = (last: string | null) => ({
  status: 'ready',
  data: { asOf: '2026-12-07T00:00:00Z', value: { 'BTC-PERP': { symbol: 'BTC-PERP', last, mark: '60005' } } },
});

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setDefaultPoller(testPoller);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setDefaultPoller(null);
});
const lastShown = () => {
  act(() =>
    root.render(
      <TestSessionProvider value={{ userId: null, api: sessionApi }}>
        <PositionLast symbol="BTC-PERP" tick="1" />
      </TestSessionProvider>,
    ),
  );
  return host.textContent;
};

describe('the positions table’s Last', () => {
  it('shows the tape’s newest trade when the perpetual’s ticker has no last trade (issue 14398)', () => {
    reads.tickers = ticker(null);
    reads.tape = [{ price: '60010' }, { price: '59990' }];
    expect(lastShown()).toBe('60,010');
  });

  it('shows the ticker’s last trade when the venue publishes one', () => {
    reads.tickers = ticker('60020');
    reads.tape = [{ price: '60010' }];
    expect(lastShown()).toBe('60,020');
  });

  it('shows a dash while neither has a trade, never the mark', () => {
    reads.tickers = ticker(null);
    reads.tape = [];
    expect(lastShown()).toBe('—');
    reads.tape = null;
    expect(lastShown()).toBe('—');
  });
});
