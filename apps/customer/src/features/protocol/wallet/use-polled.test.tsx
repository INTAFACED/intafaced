// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../../../shared/api';
import { usePolled } from './use-polled';

type Reply = ReturnType<typeof usePolled<number>>;

let root: Root;
let host: HTMLDivElement;
const seen: Reply[] = [];
let rerender: (() => void) | null = null;

function Probe({ load, tick }: { load: () => Promise<ApiResult<number>>; tick: number }) {
  seen.push(usePolled(load, 'k', 60_000));
  return <span data-tick={tick} />;
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  seen.length = 0;
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  rerender = null;
});

describe('usePolled', () => {
  it('hands back the same reply and reload until a read changes it', async () => {
    let value = 1;
    const load = () => Promise.resolve<ApiResult<number>>({ ok: true, data: value });
    let tick = 0;
    rerender = () => root.render(<Probe load={load} tick={++tick} />);
    await act(async () => rerender?.());
    const first = seen.at(-1)!;
    expect(first.data).toBe(1);

    act(() => rerender?.());
    const again = seen.at(-1)!;
    expect(again).toBe(first);
    expect(again.reload).toBe(first.reload);

    value = 2;
    await act(async () => first.reload());
    const after = seen.at(-1)!;
    expect(after.data).toBe(2);
    expect(after).not.toBe(first);
    expect(after.reload).toBe(first.reload);
  });
});

// Catches: a hidden standing card still reads balances every three seconds and misses the first foreground refresh.
it('pauses opted-in reads, ignores a late answer and refreshes once on return without pausing other work', async () => {
  vi.useFakeTimers({ now: 1000 });
  const previous = Object.getOwnPropertyDescriptor(document, 'visibilityState');
  const change = async (next: boolean) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: next ? 'visible' : 'hidden' });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
  };
  let loads = 0,
    receipts = 0;
  let finish: (answer: ApiResult<number>) => void = () => undefined;
  const load = async (): Promise<ApiResult<number>> => {
    loads++;
    if (loads === 1)
      return new Promise((resolve) => {
        finish = resolve;
      });
    return { ok: true, data: 7 };
  };
  const other = async (): Promise<ApiResult<number>> => ({ ok: true, data: ++receipts });
  function Reads() {
    seen.push(usePolled(load, 'balance', 3000, 'foreground'));
    usePolled(other, 'receipt', 3000);
    return null;
  }
  try {
    await act(async () => root.render(<Reads />));
    expect(loads).toBe(1);
    await change(false);
    await act(async () => {
      finish({ ok: true, data: 5 });
      await vi.advanceTimersByTimeAsync(12000);
    });
    expect(seen.at(-1)?.data).toBeNull();
    expect(loads).toBe(1);
    expect(receipts).toBe(5);
    await change(true);
    await change(true);
    expect(loads).toBe(2);
    expect(seen.at(-1)?.data).toBe(7);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(loads).toBe(3);
  } finally {
    if (previous) Object.defineProperty(document, 'visibilityState', previous);
    else Reflect.deleteProperty(document, 'visibilityState');
    vi.useRealTimers();
  }
});
