// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiResult } from './api';
import { useOpenWrite } from './open-write';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

describe('useOpenWrite', () => {
  it('writes once per key, shows the answer, writes again on retry, and drops an answer for a key it left', async () => {
    const calls: string[] = [];
    const pending = new Map<string, ReturnType<typeof deferred<ApiResult<string>>>>();
    let retry = () => {};
    function Probe({ id }: { id: string }): ReactNode {
      const opened = useOpenWrite(() => {
        const n = `${id}#${calls.filter((c) => c.startsWith(id)).length + 1}`;
        calls.push(n);
        const d = deferred<ApiResult<string>>();
        pending.set(n, d);
        return d.promise;
      }, `conversation:${id}`);
      retry = opened.retry;
      return opened.resource.status === 'ready' ? opened.resource.data : opened.resource.status;
    }
    act(() => root.render(<Probe id="a" />));
    expect(host.textContent).toBe('loading');
    act(() => root.render(<Probe id="a" />));
    expect(calls).toEqual(['a#1']);
    await act(async () => pending.get('a#1')!.resolve({ ok: true, data: 'read a' }));
    expect(host.textContent).toBe('read a');
    act(() => retry());
    expect(calls).toEqual(['a#1', 'a#2']);
    act(() => root.render(<Probe id="b" />));
    await act(async () => pending.get('a#2')!.resolve({ ok: true, data: 'stale a' }));
    expect(host.textContent).toBe('loading');
    await act(async () => pending.get('b#1')!.resolve({ ok: true, data: 'read b' }));
    expect(host.textContent).toBe('read b');
  });
});
