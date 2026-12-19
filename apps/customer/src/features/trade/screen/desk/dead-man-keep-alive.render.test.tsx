// @vitest-environment happy-dom
import { act, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDefaultPoller, type Poller } from '../../../../data/poll';
import type { CancelAllAfter } from '../../trade-api';
import { TestSessionProvider } from '../../../session';
import { DeadMan } from './DeadMan';
import { useRefreshPrivate } from './data';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TIMEOUT = 60;
const armed = (timeout: number): CancelAllAfter => ({
  armed: timeout > 0,
  timeout,
  triggerTime: timeout > 0 ? new Date(Date.now() + timeout * 1000).toISOString() : null,
  timeouts: [60, 300],
});
const api = {
  cancelAllAfter: vi.fn(async () => ({ ok: true as const, data: armed(60) })),
  armCancelAllAfter: vi.fn(async (timeout: number) => ({ ok: true as const, data: armed(timeout) })),
};
const refresh = vi.fn();
const LOADING = { status: 'loading' as const };
const testPoller: Poller = {
  source: (() => ({ subscribe: () => () => undefined, getSnapshot: () => LOADING })) as Poller['source'],
  refresh,
  recordExternalRequest: () => undefined,
  stats: () => ({ requestsLastMinute: 0, peakPerMinute: 0, totalRequests: 0, deferred: 0, limit: 60, activeKeys: 0 }),
  dispose: () => undefined,
};
const sessionApi = {
  rest: (path: string, _schema: unknown, opts?: { method?: string; body?: { timeout?: number } }) => {
    if (path === '/orders/cancel-all-after') {
      if (opts?.method === 'POST') return api.armCancelAllAfter(opts.body?.timeout ?? 0);
      return api.cancelAllAfter();
    }
    return new Promise(() => undefined);
  },
};
const sessionValue = { userId: 'TEST-user', api: sessionApi };

function Desk({ everyMs }: { everyMs: number }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), everyMs);
    return () => clearInterval(id);
  }, [everyMs]);
  const refresh = useRefreshPrivate();
  return <DeadMan onChanged={refresh} />;
}

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  setDefaultPoller(testPoller);
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    now: Date.parse('2026-12-08T12:00:00.000Z'),
  });
  api.cancelAllAfter.mockClear();
  api.armCancelAllAfter.mockClear();
  refresh.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setDefaultPoller(null);
  vi.useRealTimers();
});

describe('J-dead-man keep-alive', () => {
  it('keeps the same refresh function across renders', () => {
    const seen: Array<() => void> = [];
    let bump!: () => void;
    function Probe({ n }: { n: number }) {
      seen.push(useRefreshPrivate());
      return <i>{n}</i>;
    }
    function Host() {
      const [n, setN] = useState(1);
      bump = () => setN((v) => v + 1);
      return <Probe n={n} />;
    }
    act(() =>
      root.render(
        <TestSessionProvider value={sessionValue}>
          <Host />
        </TestSessionProvider>,
      ),
    );
    act(() => bump());
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(seen[0]);
  });

  it('pushes the deadline out every third of the timeout while the desk re-renders faster than that', async () => {
    await act(async () =>
      root.render(
        <TestSessionProvider value={sessionValue}>
          <Desk everyMs={5000} />
        </TestSessionProvider>,
      ),
    );
    await act(async () => undefined);
    const button = [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-haspopup') === 'dialog');
    expect(button).toBeDefined();
    await act(async () => button!.click());
    const keepAlive = document.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(keepAlive).not.toBeNull();
    await act(async () => keepAlive!.click());
    expect(keepAlive!.checked).toBe(true);
    expect(api.armCancelAllAfter).not.toHaveBeenCalled();

    const seconds = async (n: number) => {
      for (let i = 0; i < n; i += 1) await act(async () => vi.advanceTimersByTimeAsync(1000));
    };
    await seconds(21);
    expect(api.armCancelAllAfter).toHaveBeenCalledTimes(1);
    await seconds(40);
    expect(api.armCancelAllAfter).toHaveBeenCalledTimes(3);
    expect(api.armCancelAllAfter.mock.calls.every(([timeout]) => timeout === TIMEOUT)).toBe(true);
    expect(refresh).toHaveBeenCalledWith('desk-open:TEST-user');
  });
});
