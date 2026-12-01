// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiResult } from '../../../shared/api';
import { useResource } from '../../../shared/resource';
import { useReadAt } from './hooks';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  vi.useRealTimers();
  act(() => root.unmount());
  host.remove();
});

describe('useReadAt', () => {
  // A room reloads its read after a write (a link turned off, a payout approved) and must then show the new answer.
  // While the reload is under way `useResource` hands back a new loading object on every render, which must not keep
  // the room re-rendering forever.
  it('lets a room reload its read after a write and show the new answer', async () => {
    const pending: Array<(value: ApiResult<string>) => void> = [];
    const shown: Array<{ value: string | null; at: string | null }> = [];
    let reload = () => {};
    function Room() {
      const read = useResource(() => new Promise<ApiResult<string>>((resolve) => pending.push(resolve)), 'room');
      const at = useReadAt(read.resource.status === 'ready', read.resource);
      reload = read.reload;
      shown.push({ value: read.resource.status === 'ready' ? read.resource.data : null, at });
      return null;
    }
    await act(async () => root.render(<Room />));
    expect(shown.at(-1)).toEqual({ value: null, at: null });
    await act(async () => pending.shift()!({ ok: true, data: 'Available' }));
    expect(shown.at(-1)?.value).toBe('Available');
    const firstAt = shown.at(-1)?.at;
    expect(firstAt).toEqual(expect.any(String));

    await act(async () => reload());
    expect(shown.at(-1)).toEqual({ value: null, at: null });
    await act(async () => pending.shift()!({ ok: true, data: 'Deactivated' }));
    expect(shown.at(-1)?.value).toBe('Deactivated');
    expect(shown.at(-1)?.at).toEqual(expect.any(String));
  });

  it('keeps one time for one answer across renders, and a new time for a new answer', async () => {
    const answers = [{ n: 1 }, { n: 2 }];
    const seen: Array<string | null> = [];
    function Probe({ ready, signal }: { ready: boolean; signal: object }) {
      seen.push(useReadAt(ready, signal));
      return null;
    }
    await act(async () => root.render(<Probe ready={false} signal={{}} />));
    await act(async () => root.render(<Probe ready={false} signal={{}} />));
    expect(seen.every((at) => at === null)).toBe(true);
    await act(async () => root.render(<Probe ready signal={answers[0]!} />));
    const first = seen.at(-1);
    expect(first).toEqual(expect.any(String));
    await act(async () => root.render(<Probe ready signal={answers[0]!} />));
    expect(seen.at(-1)).toBe(first);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 5_000);
    await act(async () => root.render(<Probe ready signal={answers[1]!} />));
    expect(seen.at(-1)).toEqual(expect.any(String));
    expect(seen.at(-1)).not.toBe(first);
    await act(async () => root.render(<Probe ready={false} signal={{}} />));
    expect(seen.at(-1)).toBeNull();
  });
});
