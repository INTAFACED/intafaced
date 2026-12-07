// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useBackoffPoll } from './backoff-poll';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('useBackoffPoll', () => {
  it('aborts the signal its check was given once the key has gone, so a read still in flight is dropped', async () => {
    const signals: AbortSignal[] = [];
    function Probe({ id }: { id: string | null }) {
      useBackoffPoll(
        id,
        (signal) => {
          signals.push(signal);
          return new Promise<void>(() => undefined);
        },
        () => 5_000,
      );
      return null;
    }
    act(() => root.render(<Probe id="a" />));
    expect(signals.map((s) => s.aborted)).toEqual([false]);
    act(() => root.render(<Probe id="b" />));
    expect(signals.map((s) => s.aborted)).toEqual([true, false]);
  });
});
