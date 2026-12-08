// @vitest-environment happy-dom
// The dead-man switch's keep-alive pushes the deadline out on its own rhythm however often the desk re-renders.
// TEST figures: a 60 s switch, the desk re-rendering every 5 s.
import { act, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CancelAllAfter } from '../../../features/trade/trade-api';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TIMEOUT = 60;
const { api, env } = vi.hoisted(() => {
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
  // The data env is memoised on the session, so it is the same object on every render.
  const env = { userId: 'TEST-user', api: {}, poller: { refresh: vi.fn() } };
  return { api, env };
});
vi.mock('../../../data/hooks', async (original) => ({
  ...(await original<typeof import('../../../data/hooks')>()),
  useDataEnv: () => env,
}));
vi.mock('./data', async (original) => ({
  ...(await original<typeof import('./data')>()),
  useDeskApi: () => api,
}));
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

const { DeadMan } = await import('./DeadMan');
const { useRefreshPrivate } = await import('./data');

/** The bottom tabs' wiring: `onChanged` is the private-lists refresh, and the desk re-renders every `everyMs`. */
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
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
    now: Date.parse('2026-12-08T12:00:00.000Z'),
  });
  api.cancelAllAfter.mockClear();
  api.armCancelAllAfter.mockClear();
  env.poller.refresh.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('J-dead-man keep-alive', () => {
  it('keeps the same refresh function across renders', () => {
    const seen: Array<() => void> = [];
    function Probe({ n }: { n: number }) {
      seen.push(useRefreshPrivate());
      return <i>{n}</i>;
    }
    act(() => root.render(<Probe n={1} />));
    act(() => root.render(<Probe n={2} />));
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(seen[0]);
  });

  it('pushes the deadline out every third of the timeout while the desk re-renders faster than that', async () => {
    await act(async () => root.render(<Desk everyMs={5000} />));
    await act(async () => undefined);
    const button = [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-haspopup') === 'dialog');
    expect(button).toBeDefined();
    await act(async () => button!.click());
    const keepAlive = document.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(keepAlive).not.toBeNull();
    await act(async () => keepAlive!.click());
    expect(keepAlive!.checked).toBe(true);
    expect(api.armCancelAllAfter).not.toHaveBeenCalled();

    // 20 s is a third of 60 s: by 21 s one refresh has gone out, by 61 s three, all for the armed timeout. A second at a
    // time, so each of the desk's re-renders lands before the clock moves on.
    const seconds = async (n: number) => {
      for (let i = 0; i < n; i += 1) await act(async () => vi.advanceTimersByTimeAsync(1000));
    };
    await seconds(21);
    expect(api.armCancelAllAfter).toHaveBeenCalledTimes(1);
    await seconds(40);
    expect(api.armCancelAllAfter).toHaveBeenCalledTimes(3);
    expect(api.armCancelAllAfter.mock.calls.every(([timeout]) => timeout === TIMEOUT)).toBe(true);
    // Each refresh asks the private lists again.
    expect(env.poller.refresh).toHaveBeenCalledWith('desk-open:TEST-user');
  });
});
